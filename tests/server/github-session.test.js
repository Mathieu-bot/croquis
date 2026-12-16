import { test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, verify } from "node:crypto";
import { onRequestPost } from "../../functions/api/github/session.js";
import { appJwt } from "../../functions/_lib/github-app.js";
import { readTicket } from "../../functions/_lib/ticket.js";
import { createD1 } from "../fakes/d1.js";

const ORIGIN = "https://skizz.pages.dev";
const API = "https://api.github.com";
const OAUTH = "https://github.com/login/oauth/access_token";
const NOW = 1_800_000_000_000;
const keys = generateKeyPairSync("rsa", { modulusLength: 2048 });
const PKCS8 = keys.privateKey.export({ type: "pkcs8", format: "pem" });
const PKCS1 = keys.privateKey.export({ type: "pkcs1", format: "pem" });
const PUBLIC = keys.publicKey.export({ type: "spki", format: "pem" });
const json = (data, status = 200) => new Response(JSON.stringify(data), { status });

function fakeGitHub({
  installations = [{ id: 11, repository_selection: "all", account: { type: "User", login: "alice" } }],
  owned = {},
  selected = {},
  reachCreated = true,
  canCreate = true,
  failSetup = 0,
  users = { "user-access": { id: 7, login: "alice" }, "legacy-access": { id: 7, login: "alice" } },
  codes = { c0de: "user-access" },
  refresh = {},
  oauthStatus = 200,
} = {}) {
  const state = { installations, owned: { ...owned }, selected: { ...selected }, reachCreated, canCreate, failSetup, users, codes, refresh, oauthStatus, mintStatus: 0, nextId: 500, calls: [] };
  let tokens = 0;
  globalThis.fetch = async (url, init = {}) => {
    const body = init.body ? JSON.parse(init.body) : undefined;
    state.calls.push({ url, method: init.method ?? "GET", body, headers: init.headers ?? {} });
    if (url === OAUTH) {
      if (state.oauthStatus !== 200) return json({ error: "temporary" }, state.oauthStatus);
      const access = body.code ? state.codes[body.code] : state.refresh[body.refresh_token];
      return access ? json({ access_token: access, expires_in: 28800, refresh_token: "rotated-refresh", refresh_token_expires_in: 15811200 }) : json({ error: "bad_verification_code" });
    }
    if (url.includes("/app/installations/")) {
      if (state.mintStatus) return json({ message: "refused" }, state.mintStatus);
      const jwt = String(init.headers?.Authorization ?? "").replace(/^Bearer /, "");
      const [head, payload, signature] = jwt.split(".");
      const valid = verify("RSA-SHA256", Buffer.from(`${head}.${payload}`), PUBLIC, Buffer.from(signature, "base64url"));
      const claims = JSON.parse(Buffer.from(payload, "base64url").toString());
      state.lastJwt = { valid, head: JSON.parse(Buffer.from(head, "base64url").toString()), claims };
      return json({ token: `opaque-token-${++tokens}`, expires_at: new Date(NOW + 3600_000).toISOString() });
    }
    const token = String(init.headers?.Authorization ?? "").replace(/^Bearer /, "");
    const user = state.users[token];
    if (!user) return json({ message: "Bad credentials" }, 401);
    if (url === `${API}/user`) return json(user);
    if (url.startsWith(`${API}/user/installations?`)) {
      if (state.failSetup) return json({ message: "boom" }, state.failSetup);
      return json({ installations: state.installations });
    }
    const repoMatch = url.match(new RegExp(`^${API}/repos/([^/]+)/([^/?]+)$`));
    if (repoMatch) {
      const key = `${repoMatch[1]}/${repoMatch[2]}`;
      if (state.owned[key]) return json({ id: state.owned[key], name: repoMatch[2], owner: { login: repoMatch[1] } });
      return json({ message: "Not Found" }, 404);
    }
    const reposMatch = url.match(new RegExp(`^${API}/user/installations/(\\d+)/repositories`));
    if (reposMatch) {
      const page = Number(new URL(url).searchParams.get("page") || 1);
      const repos = state.selected[reposMatch[1]] ?? [];
      const slice = repos.slice((page - 1) * 100, page * 100);
      return json({ repositories: slice.map((r) => typeof r === "string" ? { id: 900 + r.length, name: r, owner: { login: "alice" }, private: true, permissions: { push: true } } : r) });
    }
    if (url === `${API}/user/repos` && init.method === "POST") {
      if (!state.canCreate) return json({ message: "Not allowed" }, 403);
      const id = state.nextId++;
      const created = { id, name: body.name, owner: { login: "alice" }, private: true, default_branch: "main" };
      state.owned[`alice/${body.name}`] = id;
      if (state.reachCreated) for (const installation of state.installations) {
        if (installation.repository_selection === "selected") (state.selected[installation.id] ||= []).push(created);
      }
      return json(created, 201);
    }
    throw new Error(`unexpected GitHub call ${url}`);
  };
  return state;
}

function envWith(overrides = {}) {
  return {
    DB: createD1(),
    GITHUB_CLIENT_SECRET: "client-secret",
    GITHUB_APP_PRIVATE_KEY: PKCS8,
    TICKET_SECRET: "ticket-secret",
    GITHUB_COMMIT_NAME: "Mathieu-bot",
    GITHUB_COMMIT_EMAIL: "12345+Mathieu-bot@users.noreply.github.com",
    GITHUB_APP_BOT_EMAIL: "67890+skizz-app[bot]@users.noreply.github.com",
    ...overrides,
  };
}

async function call(env, body, { cookie, origin = ORIGIN, now = NOW } = {}) {
  const headers = { Origin: origin, "Content-Type": "application/json" };
  if (cookie) headers.Cookie = cookie;
  const res = await onRequestPost({
    request: new Request(`${ORIGIN}/api/github/session`, { method: "POST", headers, body: JSON.stringify(body) }),
    env,
  }, now);
  const setCookies = res.headers.getSetCookie ? res.headers.getSetCookie() : [res.headers.get("set-cookie")].filter(Boolean);
  return { res, setCookies, body: res.status === 204 ? null : await res.json() };
}

const pair = (cookie) => cookie.split(";")[0];
const sessionPair = (cookies) => pair(cookies.find((c) => c.startsWith("__Host-skizz_session=")));
const setupPair = (cookies) => pair(cookies.find((c) => c.startsWith("__Host-skizz_setup=")));

test("login exchanges the code, creates a private empty repository and returns only a short-lived scoped token", async () => {
  const gh = fakeGitHub();
  const env = envWith();
  const { res, setCookies, body } = await call(env, { action: "login", code: "c0de", remembered: null });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("Cache-Control"), "no-store");
  assert.equal(body.token, "opaque-token-1");
  assert.equal(body.expiresAt, NOW + 3600_000);
  assert.deepEqual(body.repo, { owner: "alice", name: "skizz-drawings" });
  assert.deepEqual(body.commit, { name: "Mathieu-bot", email: "12345+Mathieu-bot@users.noreply.github.com" });
  assert.deepEqual(body.coAuthor, { name: "skizz-app[bot]", email: "67890+skizz-app[bot]@users.noreply.github.com" });
  assert.equal("access_token" in body, false);
  assert.equal("refresh_token" in body, false);
  assert.deepEqual(await readTicket("ticket-secret", body.ticket, NOW), { id: 7, login: "alice" });
  assert.equal(gh.lastJwt.valid, true);
  assert.equal(gh.lastJwt.head.alg, "RS256");
  assert.equal(gh.lastJwt.claims.iss, "Iv23liOY7XXrUC9H2OIf");
  assert.ok(gh.lastJwt.claims.exp - gh.lastJwt.claims.iat <= 600);
  const minted = gh.calls.find((c) => c.url.includes("/access_tokens"));
  assert.deepEqual(minted.body, { repository_ids: [500], permissions: { contents: "write", metadata: "read" } });
  const created = gh.calls.find((c) => c.url === `${API}/user/repos`);
  assert.equal(created.body.auto_init, false);
  assert.equal(created.body.private, true);
  const oauth = gh.calls.find((c) => c.url === OAUTH);
  assert.equal(oauth.body.client_secret, "client-secret");
  const cookie = setCookies.find((c) => c.startsWith("__Host-skizz_session="));
  assert.match(cookie, /; Path=\/; Max-Age=15552000; HttpOnly; Secure; SameSite=Lax$/);
  const id = sessionPair(setCookies).split("=")[1];
  const row = await env.DB.prepare("SELECT * FROM sessions").first();
  assert.notEqual(row.id_hash, id);
  assert.equal(JSON.stringify(row).includes(id), false);
  assert.equal(JSON.stringify(row).includes("user-access"), false);
  assert.equal(JSON.stringify(row).includes("opaque-token"), false);
});

test("a session cookie returns fresh scoped tokens and logout removes the session", async () => {
  fakeGitHub();
  const env = envWith();
  const login = await call(env, { action: "login", code: "c0de" });
  const cookie = sessionPair(login.setCookies);
  const renewed = await call(env, { action: "token" }, { cookie, now: NOW + 1000 });
  assert.equal(renewed.res.status, 200);
  assert.equal(renewed.body.token, "opaque-token-2");
  assert.ok(renewed.body.ticket);
  assert.ok(renewed.setCookies.some((c) => c.startsWith("__Host-skizz_session=") && c.includes("Max-Age=15552000")));
  const out = await call(env, { action: "logout" }, { cookie });
  assert.equal(out.res.status, 204);
  assert.ok(out.setCookies.some((c) => c.startsWith("__Host-skizz_session=;") && c.includes("Max-Age=0")));
  assert.equal((await env.DB.prepare("SELECT * FROM sessions").first()), null);
  const after = await call(env, { action: "token" }, { cookie });
  assert.equal(after.res.status, 401);
});

test("an installation refusal ends the session; missing or bad cookies are refused", async () => {
  const gh = fakeGitHub();
  const env = envWith();
  assert.equal((await call(env, { action: "token" })).res.status, 401);
  const login = await call(env, { action: "login", code: "c0de" });
  const cookie = sessionPair(login.setCookies);
  gh.mintStatus = 401;
  const refused = await call(env, { action: "token" }, { cookie });
  assert.equal(refused.res.status, 401);
  assert.ok(refused.setCookies.some((c) => c.includes("Max-Age=0")));
  assert.equal(await env.DB.prepare("SELECT * FROM sessions").first(), null);
});

test("multiple repositories are chosen through a signed setup cookie, not a session", async () => {
  const gh = fakeGitHub({
    installations: [{ id: 11, repository_selection: "selected", account: { type: "User", login: "alice" } }],
    selected: { 11: [
      { id: 101, name: "alpha", owner: { login: "alice" }, private: true, permissions: { push: true } },
      { id: 102, name: "beta", owner: { login: "alice" }, private: true, permissions: { push: true } },
    ] },
  });
  const env = envWith();
  const login = await call(env, { action: "login", code: "c0de" });
  assert.equal(login.res.status, 200);
  assert.deepEqual(login.body, { choices: [{ owner: "alice", name: "alpha" }, { owner: "alice", name: "beta" }] });
  assert.equal(await env.DB.prepare("SELECT * FROM sessions").first(), null);
  const setupCookie = setupPair(login.setCookies);
  assert.ok(setupCookie);
  assert.equal((await call(env, { action: "choose", owner: "alice", name: "other" }, { cookie: setupCookie })).res.status, 400);
  const tampered = setupCookie.replace(/.$/, (c) => (c === "a" ? "b" : "a"));
  assert.equal((await call(env, { action: "choose", owner: "alice", name: "beta" }, { cookie: tampered })).res.status, 401);
  const chosen = await call(env, { action: "choose", owner: "alice", name: "beta" }, { cookie: setupCookie });
  assert.equal(chosen.res.status, 200);
  assert.deepEqual(chosen.body.repo, { owner: "alice", name: "beta" });
  assert.ok(sessionPair(chosen.setCookies));
  assert.ok(chosen.setCookies.some((c) => c.startsWith("__Host-skizz_setup=;") && c.includes("Max-Age=0")));
  const minted = gh.calls.find((c) => c.url.includes("/access_tokens"));
  assert.deepEqual(minted.body.repository_ids, [102]);
  assert.equal(await env.DB.prepare("SELECT * FROM sessions").first() !== null, true);
});

test("needsInstall creates no cookie and no session", async () => {
  fakeGitHub({ installations: [] });
  const env = envWith();
  const login = await call(env, { action: "login", code: "c0de" });
  assert.equal(login.res.status, 200);
  assert.deepEqual(login.body, { needsInstall: true });
  assert.equal(login.setCookies.length, 0);
  assert.equal(await env.DB.prepare("SELECT * FROM sessions").first(), null);
});

test("migration tries a valid access token first and leaves the refresh token unused", async () => {
  const gh = fakeGitHub({ owned: { "alice/skizz-drawings": 99 }, refresh: { "old-refresh": "from-refresh" } });
  const env = envWith();
  const migrated = await call(env, { action: "migrate", access_token: "legacy-access", refresh_token: "old-refresh", remembered: "alice/skizz-drawings" });
  assert.equal(migrated.res.status, 200);
  assert.equal(migrated.body.repo.name, "skizz-drawings");
  assert.equal(gh.calls.some((c) => c.url === OAUTH), false);
});

test("migration falls back to the refresh token only when the access token is refused", async () => {
  const gh = fakeGitHub({ owned: { "alice/skizz-drawings": 99 }, refresh: { "old-refresh": "from-refresh" } });
  gh.users["from-refresh"] = { id: 7, login: "alice" };
  const env = envWith();
  const migrated = await call(env, { action: "migrate", access_token: "expired-access", refresh_token: "old-refresh" });
  assert.equal(migrated.res.status, 200);
  const oauth = gh.calls.find((c) => c.url === OAUTH);
  assert.equal(oauth.body.grant_type, "refresh_token");
  assert.equal(oauth.body.refresh_token, "old-refresh");
  assert.equal("refresh_token" in migrated.body, false);
  assert.equal("access_token" in migrated.body, false);
});

test("migration refuses expired tokens and does not fall back on a non-auth setup failure", async () => {
  const gh = fakeGitHub({ refresh: {} });
  const env = envWith();
  const expired = await call(env, { action: "migrate", access_token: "expired", refresh_token: "spent" });
  assert.equal(expired.res.status, 401);
  assert.equal(await env.DB.prepare("SELECT * FROM sessions").first(), null);
  gh.users["legacy-access"] = { id: 7, login: "alice" };
  gh.failSetup = 500;
  gh.calls.length = 0;
  const refused = await call(env, { action: "migrate", access_token: "legacy-access", refresh_token: "old-refresh" });
  assert.equal(refused.res.status, 502);
  assert.equal(gh.calls.some((c) => c.url === OAUTH && c.body.refresh_token), false);
});

test("the token endpoint is rate limited per session and keeps opaque tokens untouched", async () => {
  fakeGitHub();
  const env = envWith();
  const login = await call(env, { action: "login", code: "c0de" });
  const cookie = sessionPair(login.setCookies);
  const row = await env.DB.prepare("SELECT id_hash FROM sessions").first();
  const window = Math.floor((NOW + 1000) / (10 * 60 * 1000));
  await env.DB.prepare("INSERT INTO hits (key, window, count) VALUES (?, ?, 60)").bind(`github-token:${row.id_hash}`, window).run();
  const limited = await call(env, { action: "token" }, { cookie, now: NOW + 1000 });
  assert.equal(limited.res.status, 429);
  assert.equal(limited.body.error, "too_many_requests");
});

test("configuration, origin, malformed bodies and PKCS#1 keys are handled safely", async () => {
  fakeGitHub();
  const env = envWith();
  assert.equal((await call(env, { action: "login", code: "c0de" }, { origin: "https://evil.example" })).res.status, 403);
  assert.equal((await call(envWith({ GITHUB_APP_PRIVATE_KEY: "" }), { action: "login", code: "c0de" })).res.status, 503);
  assert.equal((await call(env, { action: "nope" })).res.status, 400);
  assert.equal((await call(env, { action: "login" })).res.status, 400);
  assert.equal((await call(env, { action: "migrate" })).res.status, 400);
  const pkcs1Env = envWith({ GITHUB_APP_PRIVATE_KEY: PKCS1 });
  const res = await call(pkcs1Env, { action: "login", code: "c0de" });
  assert.equal(res.res.status, 200);
  const jwt = await appJwt(PKCS1, NOW);
  const [h, p, s] = jwt.split(".");
  assert.equal(verify("RSA-SHA256", Buffer.from(`${h}.${p}`), PUBLIC, Buffer.from(s, "base64url")), true);
  const claims = JSON.parse(Buffer.from(p, "base64url").toString());
  assert.equal(claims.iat, Math.floor(NOW / 1000) - 60);
  assert.equal(claims.exp - claims.iat, 600);
});
