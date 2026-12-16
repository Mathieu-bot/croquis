// GitHub App authentication: signs the app JWT and asks GitHub for a short-lived token
// limited to one repository (D6, F8).
export const CLIENT_ID = "Iv23liOY7XXrUC9H2OIf";
const GITHUB_API = "https://api.github.com";

export class GitHubTokenError extends Error {
  constructor(status, code) {
    super(code);
    this.status = status;
    this.code = code;
  }
}

const base64url = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes)))
  .replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");

function pemBody(pem) {
  const text = String(pem ?? "").trim();
  const pkcs1 = text.includes("BEGIN RSA PRIVATE KEY");
  const pkcs8 = text.includes("BEGIN PRIVATE KEY");
  const header = pkcs1 ? "-----BEGIN RSA PRIVATE KEY-----" : pkcs8 ? "-----BEGIN PRIVATE KEY-----" : null;
  const footer = pkcs1 ? "-----END RSA PRIVATE KEY-----" : pkcs8 ? "-----END PRIVATE KEY-----" : null;
  if (!header) throw new Error("unsupported private key");
  const start = text.indexOf(header);
  const end = text.indexOf(footer);
  if (end < 0) throw new Error("unsupported private key");
  const body = text.slice(start + header.length, end).replace(/\s+/g, "");
  try { return { bytes: Uint8Array.from(atob(body), (c) => c.charCodeAt(0)), pkcs1 }; }
  catch { throw new Error("unsupported private key"); }
}

const derLength = (length) => {
  if (length < 128) return Uint8Array.of(length);
  const bytes = [];
  for (let n = length; n > 0; n = Math.floor(n / 256)) bytes.unshift(n % 256);
  return Uint8Array.of(0x80 | bytes.length, ...bytes);
};

function concat(...parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

// GitHub gives a PKCS#1 RSA key; WebCrypto imports PKCS#8.
function pkcs8(pkcs1) {
  const version = Uint8Array.of(0x02, 0x01, 0x00);
  const algorithm = Uint8Array.of(
    0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01, 0x05, 0x00,
  );
  const octet = concat(Uint8Array.of(0x04), derLength(pkcs1.length), pkcs1);
  const body = concat(version, algorithm, octet);
  return concat(Uint8Array.of(0x30), derLength(body.length), body);
}

async function privateKey(pem) {
  const { bytes, pkcs1 } = pemBody(pem);
  const der = pkcs1 ? pkcs8(bytes) : bytes;
  return crypto.subtle.importKey("pkcs8", der, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
}

export async function appJwt(pem, now = Date.now()) {
  let key;
  try { key = await privateKey(pem); }
  catch { throw new GitHubTokenError(500, "server_not_configured"); }
  const seconds = Math.floor(now / 1000);
  const header = base64url(new TextEncoder().encode(JSON.stringify({ alg: "RS256", typ: "JWT" })));
  const payload = base64url(new TextEncoder().encode(JSON.stringify({
    iat: seconds - 60,
    exp: seconds + 540,
    iss: CLIENT_ID,
  })));
  let signature;
  try {
    signature = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(`${header}.${payload}`));
  } catch {
    throw new GitHubTokenError(500, "server_not_configured");
  }
  return `${header}.${payload}.${base64url(signature)}`;
}

export async function installationToken(env, installationId, repoId, now = Date.now()) {
  const jwt = await appJwt(env.GITHUB_APP_PRIVATE_KEY, now);
  let res;
  try {
    res = await fetch(`${GITHUB_API}/app/installations/${installationId}/access_tokens`, {
      method: "POST",
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${jwt}`,
        "User-Agent": "skizz",
        "X-GitHub-Api-Version": "2022-11-28",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        repository_ids: [repoId],
        permissions: { contents: "write", metadata: "read" },
      }),
    });
  } catch {
    throw new GitHubTokenError(502, "github_unreachable");
  }
  let data;
  try { data = await res.json(); }
  catch { throw new GitHubTokenError(502, "github_unreachable"); }
  if (!res.ok || typeof data?.token !== "string" || !data.token) {
    throw new GitHubTokenError(res.status === 401 || res.status === 403 || res.status === 404 || res.status === 422 ? 401 : 502, "github_auth_failed");
  }
  const expiresAt = Date.parse(data.expires_at);
  return { token: data.token, expiresAt: Number.isFinite(expiresAt) ? expiresAt : now + 3600_000 };
}
