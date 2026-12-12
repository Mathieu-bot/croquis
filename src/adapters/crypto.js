// Web Crypto (implements src/ports/cipher.js): AES-GCM with a random IV per message, over gzipped content.
import { UserError } from "../domain/errors.js";

const FORMAT = 1; // first byte of a sealed message
const IV_BYTES = 12;
const KEY_BYTES = 32;
const PUBLIC_BYTES = 65; // an uncompressed P-256 point
const MAX_OPENED = 100 * 1024 * 1024; // GitHub's own file limit; also stops a decompression bomb

const utf8 = (text) => new TextEncoder().encode(text);
const concat = (...parts) => {
  const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  parts.reduce((at, p) => (all.set(p, at), at + p.length), 0);
  return all;
};

export const toBase64Url = (bytes) => {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
};
export const fromBase64Url = (text) => Uint8Array.from(atob(text.replaceAll("-", "+").replaceAll("_", "/")), (c) => c.charCodeAt(0));

async function through(bytes, transform, limit = Infinity) {
  const chunks = [];
  let size = 0;
  for await (const chunk of new Blob([bytes]).stream().pipeThrough(transform)) {
    size += chunk.length;
    if (size > limit) throw new UserError("error.cannotDecrypt");
    chunks.push(chunk);
  }
  return concat(...chunks);
}

const aesKey = (key) => crypto.subtle.importKey("raw", fromBase64Url(key), "AES-GCM", false, ["encrypt", "decrypt"]);
const gcm = (iv, context) => ({ name: "AES-GCM", iv, additionalData: utf8(context) });
const ECDH = { name: "ECDH", namedCurve: "P-256" };
const SIGNING = { name: "ECDSA", namedCurve: "P-256" };

// The AES key shared by one side's private key and the other side's public key.
async function agreedKey(privateKey, publicBytes) {
  const publicKey = await crypto.subtle.importKey("raw", publicBytes, ECDH, false, []);
  return crypto.subtle.deriveKey({ name: "ECDH", public: publicKey }, privateKey, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

async function tokenFor(key, purpose) {
  const base = await crypto.subtle.importKey("raw", fromBase64Url(key), "HKDF", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt: new Uint8Array(), info: utf8(`skizz:${purpose}`) }, base, 256);
  return toBase64Url(new Uint8Array(bits));
}

export function createCipher() {
  async function seal(key, context, bytes) {
    const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
    const packed = await through(bytes, new CompressionStream("gzip"));
    const secret = await crypto.subtle.encrypt(gcm(iv, context), await aesKey(key), packed);
    return concat(Uint8Array.of(FORMAT), iv, new Uint8Array(secret));
  }

  async function open(key, context, sealed) {
    if (sealed[0] !== FORMAT) throw new UserError("error.cannotDecrypt");
    let packed;
    try {
      packed = await crypto.subtle.decrypt(gcm(sealed.subarray(1, 1 + IV_BYTES), context), await aesKey(key), sealed.subarray(1 + IV_BYTES));
    } catch {
      throw new UserError("error.cannotDecrypt"); // wrong key, wrong place, or altered
    }
    return through(new Uint8Array(packed), new DecompressionStream("gzip"), MAX_OPENED);
  }

  return {
    newKey: () => toBase64Url(crypto.getRandomValues(new Uint8Array(KEY_BYTES))),
    seal,
    open,

    tokenFor,

    async mac(key, purpose, text) {
      const secret = await crypto.subtle.importKey("raw", fromBase64Url(await tokenFor(key, purpose)), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
      return toBase64Url(new Uint8Array(await crypto.subtle.sign("HMAC", secret, utf8(text))));
    },

    // Signatures keep a live room's drawing in the hands of those who hold the private key: viewers hold only the public one.
    async newSigner() {
      const pair = await crypto.subtle.generateKey(SIGNING, true, ["sign", "verify"]);
      return {
        publicKey: toBase64Url(new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey))),
        privateKey: toBase64Url(new Uint8Array(await crypto.subtle.exportKey("pkcs8", pair.privateKey))),
      };
    },

    async sign(privateKey, context, bytes) {
      const key = await crypto.subtle.importKey("pkcs8", fromBase64Url(privateKey), SIGNING, false, ["sign"]);
      return toBase64Url(new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, concat(utf8(`${context}\0`), bytes))));
    },

    /** False for anything that is not a valid signature of these bytes here: a message from a stranger is not an error. */
    async verify(publicKey, context, bytes, signature) {
      try {
        const key = await crypto.subtle.importKey("raw", fromBase64Url(publicKey), SIGNING, false, ["verify"]);
        return await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, fromBase64Url(signature), concat(utf8(`${context}\0`), bytes));
      } catch {
        return false;
      }
    },

    fingerprint: async (text) => toBase64Url(new Uint8Array(await crypto.subtle.digest("SHA-256", utf8(text)))),

    async newIdentity() {
      const pair = await crypto.subtle.generateKey(ECDH, true, ["deriveKey"]);
      return {
        publicKey: toBase64Url(new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey))),
        privateKey: await crypto.subtle.exportKey("jwk", pair.privateKey),
      };
    },

    // A one-use key pair agrees on a key with the recipient; its public half travels with the message.
    async wrapKey(publicKey, key) {
      const once = await crypto.subtle.generateKey(ECDH, true, ["deriveKey"]);
      const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
      const secret = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await agreedKey(once.privateKey, fromBase64Url(publicKey)), fromBase64Url(key));
      return toBase64Url(concat(new Uint8Array(await crypto.subtle.exportKey("raw", once.publicKey)), iv, new Uint8Array(secret)));
    },

    async unwrapKey(privateKey, wrapped) {
      const bytes = fromBase64Url(wrapped);
      const own = await crypto.subtle.importKey("jwk", privateKey, ECDH, false, ["deriveKey"]);
      try {
        const key = await crypto.subtle.decrypt(
          { name: "AES-GCM", iv: bytes.subarray(PUBLIC_BYTES, PUBLIC_BYTES + IV_BYTES) },
          await agreedKey(own, bytes.subarray(0, PUBLIC_BYTES)),
          bytes.subarray(PUBLIC_BYTES + IV_BYTES),
        );
        return toBase64Url(new Uint8Array(key));
      } catch {
        throw new UserError("error.cannotDecrypt");
      }
    },
  };
}
