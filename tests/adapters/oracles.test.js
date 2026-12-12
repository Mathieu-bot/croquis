// Our own byte routines against Node's, which are not ours.
import { test } from "node:test";
import assert from "node:assert/strict";
import zlib from "node:zlib";
import fc from "fast-check";
import { crc32 } from "../../src/adapters/zip.js";
import { toBase64 } from "../../src/adapters/github-storage.js";
import { createCipher, toBase64Url } from "../../src/adapters/crypto.js";

test("checksums and base64 agree with Node's", () => {
  fc.assert(fc.property(fc.uint8Array({ maxLength: 5000 }), (bytes) => {
    assert.equal(crc32(bytes), zlib.crc32(bytes));
    assert.equal(toBase64Url(bytes), Buffer.from(bytes).toString("base64url"));
  }));
  fc.assert(fc.property(fc.string({ unit: "binary", maxLength: 40_000 }), (text) => assert.equal(toBase64(text), Buffer.from(text, "utf8").toString("base64"))), { numRuns: 60 });
});

test("what was sealed opens again, and nothing changed by one bit does", async () => {
  const cipher = createCipher();
  const key = cipher.newKey();
  await fc.assert(fc.asyncProperty(fc.uint8Array({ maxLength: 300 }), fc.string(), fc.nat(), fc.nat(7), async (bytes, context, at, bit) => {
    const sealed = await cipher.seal(key, context, bytes);
    assert.deepEqual(await cipher.open(key, context, sealed), bytes);
    const changed = sealed.slice();
    changed[at % changed.length] ^= 1 << bit;
    await assert.rejects(cipher.open(key, context, changed));
    await assert.rejects(cipher.open(key, `${context}x`, sealed));
  }));
});
