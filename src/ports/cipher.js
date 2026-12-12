// What sharing needs from cryptography (F6). Adapter: src/adapters/crypto.js. Keys and tokens are
// base64url texts, so that they fit in a link and in a JSON file.

/**
 * @typedef {object} Cipher
 * @property {() => string} newKey   a random space key
 * @property {(key: string, context: string, bytes: Uint8Array) => Promise<Uint8Array>} seal
 *   Compresses and encrypts; only the same key and context open it.
 * @property {(key: string, context: string, sealed: Uint8Array) => Promise<Uint8Array>} open
 * @property {(key: string, purpose: string) => Promise<string>} tokenFor   a secret derived from the key
 * @property {(key: string, purpose: string, text: string) => Promise<string>} mac
 *   An HMAC of the text with a secret derived from the key: only someone holding the key can make it.
 * @property {(text: string) => Promise<string>} fingerprint   the text's SHA-256
 * @property {() => Promise<{ publicKey: string, privateKey: object }>} newIdentity   an account's key pair
 * @property {(publicKey: string, key: string) => Promise<string>} wrapKey   a space key only that account can read
 * @property {(privateKey: object, wrapped: string) => Promise<string>} unwrapKey
 * @property {() => Promise<{ publicKey: string, privateKey: string }>} newSigner   a pair for signing: the public half checks, the private half makes
 * @property {(privateKey: string, context: string, bytes: Uint8Array) => Promise<string>} sign
 * @property {(publicKey: string, context: string, bytes: Uint8Array, signature: string) => Promise<boolean>} verify   false, never an error, for a bad signature
 */
export {};
