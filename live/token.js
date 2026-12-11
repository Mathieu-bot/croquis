// A live room's pass: signed by the app's server, checked by the relay, good for a day.
const encode = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
const decode = (text) => Uint8Array.from(atob(text.replaceAll("-", "+").replaceAll("_", "/")), (c) => c.charCodeAt(0));
const keyOf = (secret) => crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
const signed = (room, exp) => new TextEncoder().encode(`${room}.${exp}`);

export const ROOM_LIFETIME = 24 * 60 * 60 * 1000;

export async function signRoom(secret, room, now = Date.now()) {
  const exp = now + ROOM_LIFETIME;
  return `${exp}.${encode(await crypto.subtle.sign("HMAC", await keyOf(secret), signed(room, exp)))}`;
}

export async function verifyRoom(secret, room, token, now = Date.now()) {
  const [exp, signature] = String(token ?? "").split(".");
  if (!secret || !signature || !(Number(exp) > now)) return false;
  try {
    return await crypto.subtle.verify("HMAC", await keyOf(secret), decode(signature), signed(room, Number(exp)));
  } catch {
    return false;
  }
}
