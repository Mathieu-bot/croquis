// An identity ticket: who signed in, signed by our server (D10). It lets our routes know the user without
// ever receiving their GitHub token (F8).

const encode = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
const decode = (text) => Uint8Array.from(atob(text.replaceAll("-", "+").replaceAll("_", "/")), (c) => c.charCodeAt(0));
const hmacKey = (secret) => crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);

const LIFETIME = 9 * 60 * 60 * 1000; // a little longer than a GitHub user token

export async function signTicket(secret, { id, login }, now = Date.now()) {
  const body = encode(new TextEncoder().encode(JSON.stringify({ id, login, exp: now + LIFETIME })));
  return `${body}.${encode(await crypto.subtle.sign("HMAC", await hmacKey(secret), new TextEncoder().encode(body)))}`;
}

/** @returns {Promise<{ id: number, login: string } | null>} */
export async function readTicket(secret, ticket, now = Date.now()) {
  const [body, signature] = String(ticket ?? "").split(".");
  if (!body || !signature) return null;
  try {
    if (!(await crypto.subtle.verify("HMAC", await hmacKey(secret), decode(signature), new TextEncoder().encode(body)))) return null;
    const { id, login, exp } = JSON.parse(new TextDecoder().decode(decode(body)));
    return exp > now ? { id, login } : null;
  } catch {
    return null;
  }
}
