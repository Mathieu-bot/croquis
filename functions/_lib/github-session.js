// Browser session cookies and the short-lived signed setup cookie used until a repository is picked.
import { first, run } from "./db.js";

export const SESSION_COOKIE = "__Host-skizz_session";
export const SETUP_COOKIE = "__Host-skizz_setup";
export const SESSION_TTL = 180 * 24 * 60 * 60 * 1000;
export const SETUP_TTL = 10 * 60 * 1000;

const encode = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes)))
  .replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
const decode = (text) => Uint8Array.from(atob(text.replaceAll("-", "+").replaceAll("_", "/")), (c) => c.charCodeAt(0));
const encoder = new TextEncoder();
const keyFor = (secret) => crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);

export const randomId = (bytes = 32) => encode(crypto.getRandomValues(new Uint8Array(bytes)));

export async function hashId(id) {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(String(id))));
  return [...digest].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function parseCookies(header) {
  const out = {};
  for (const part of String(header ?? "").split(";")) {
    const at = part.indexOf("=");
    if (at < 0) continue;
    out[part.slice(0, at).trim()] = part.slice(at + 1).trim();
  }
  return out;
}

export const cookie = (name, value, maxAge) =>
  `${name}=${value}; Path=/; Max-Age=${Math.max(0, Math.floor(maxAge))}; HttpOnly; Secure; SameSite=Lax`;

export const sessionCookie = (id) => cookie(SESSION_COOKIE, id, SESSION_TTL / 1000);
export const setupCookie = (signed) => cookie(SETUP_COOKIE, signed, SETUP_TTL / 1000);
export const clearCookie = (name) => `${name}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`;

export async function signSetup(secret, payload, now = Date.now()) {
  const body = encode(encoder.encode(JSON.stringify({ ...payload, exp: now + SETUP_TTL })));
  const signed = new TextEncoder().encode(`setup\n${body}`);
  const signature = await crypto.subtle.sign("HMAC", await keyFor(secret), signed);
  return `${body}.${encode(signature)}`;
}

export async function readSetup(secret, token, now = Date.now()) {
  const [body, signature] = String(token ?? "").split(".");
  if (!body || !signature) return null;
  try {
    const ok = await crypto.subtle.verify("HMAC", await keyFor(secret), decode(signature), encoder.encode(`setup\n${body}`));
    if (!ok) return null;
    const data = JSON.parse(new TextDecoder().decode(decode(body)));
    return Number.isFinite(data?.exp) && data.exp > now ? data : null;
  } catch {
    return null;
  }
}

export async function createSession(db, { user, repo }, now = Date.now()) {
  const id = randomId();
  await run(db, "DELETE FROM sessions WHERE expires <= ?", now);
  await run(
    db,
    `INSERT INTO sessions (id_hash, user_id, login, installation_id, repo_id, repo_owner, repo_name, created, last_seen, expires)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    await hashId(id), user.id, user.login, repo.installationId, repo.id, repo.owner, repo.name, now, now, now + SESSION_TTL,
  );
  return id;
}

export async function getSession(db, id, now = Date.now()) {
  const row = await first(db, "SELECT * FROM sessions WHERE id_hash = ?", await hashId(id));
  if (!row) return null;
  if (row.expires <= now) {
    await run(db, "DELETE FROM sessions WHERE id_hash = ?", row.id_hash);
    return null;
  }
  return row;
}

export async function touchSession(db, idHash, now = Date.now()) {
  const expires = now + SESSION_TTL;
  await run(db, "UPDATE sessions SET last_seen = ?, expires = ? WHERE id_hash = ?", now, expires, idHash);
  return expires;
}

export async function removeSession(db, id) {
  if (!id) return;
  await run(db, "DELETE FROM sessions WHERE id_hash = ?", await hashId(id));
}

export async function removeSessionByHash(db, idHash) {
  await run(db, "DELETE FROM sessions WHERE id_hash = ?", idHash);
}
