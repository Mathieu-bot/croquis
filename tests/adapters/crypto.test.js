// F6: what leaves the device opens only with the key, in its own place, and unaltered.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createCipher } from "../../src/adapters/crypto.js";

const cipher = createCipher();
const text = new TextEncoder().encode("a drawing, a drawing, a drawing ".repeat(20));

test("a sealed message opens with its key and context, and shows nothing of the content", async () => {
  const key = cipher.newKey();
  const sealed = await cipher.seal(key, "s1/d1", text);
  assert.deepEqual(await cipher.open(key, "s1/d1", sealed), text);
  assert.ok(!Buffer.from(sealed).toString("latin1").includes("drawing"));
  assert.notDeepEqual(await cipher.seal(key, "s1/d1", text), sealed, "a fresh IV each time");
});

test("a wrong key, another place or one altered byte is refused", async () => {
  const key = cipher.newKey();
  const sealed = await cipher.seal(key, "s1/d1", text);
  const altered = sealed.slice();
  altered[altered.length - 1] ^= 1;
  for (const attempt of [[cipher.newKey(), "s1/d1", sealed], [key, "s1/d2", sealed], [key, "s1/d1", altered], [key, "s1/d1", sealed.slice(1)]]) {
    await assert.rejects(cipher.open(...attempt), /error\.cannotDecrypt/);
  }
});

test("a derived token depends on the key and the purpose", async () => {
  const key = cipher.newKey();
  const write = await cipher.tokenFor(key, "write");
  assert.equal(await cipher.tokenFor(key, "write"), write);
  assert.notEqual(await cipher.tokenFor(key, "other"), write);
  assert.notEqual(await cipher.tokenFor(cipher.newKey(), "write"), write);
});

test("only the member a key is wrapped for can unwrap it", async () => {
  const [member, other] = [await cipher.newIdentity(), await cipher.newIdentity()];
  const key = cipher.newKey();
  const wrapped = await cipher.wrapKey(member.publicKey, key);
  assert.equal(await cipher.unwrapKey(member.privateKey, wrapped), key);
  await assert.rejects(cipher.unwrapKey(other.privateKey, wrapped), /error\.cannotDecrypt/);
});
