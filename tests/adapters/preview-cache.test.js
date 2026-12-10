import { test } from "node:test";
import assert from "node:assert/strict";
import { createPreviewCache } from "../../src/adapters/preview-cache.js";

// An in-memory Cache Storage with the few calls the adapter makes.
function fakeCaches() {
  const stores = new Map();
  return {
    open: async (name) => {
      if (!stores.has(name)) stores.set(name, new Map());
      const store = stores.get(name);
      return { match: async (key) => store.get(key)?.clone(), put: async (key, res) => void store.set(key, res) };
    },
    delete: async (name) => stores.delete(name),
  };
}

test("a preview not kept is undefined, an empty drawing is kept as null, and sign-out clears them", async () => {
  const cache = createPreviewCache(fakeCaches());
  assert.equal(await cache.get("abc"), undefined);
  await cache.put("abc", null);
  assert.equal(await cache.get("abc"), null);
  await cache.clear();
  assert.equal(await cache.get("abc"), undefined);
});

test("without Cache Storage nothing is kept and nothing fails", async () => {
  const cache = createPreviewCache(undefined);
  await cache.put("abc", null);
  assert.equal(await cache.get("abc"), undefined);
  await cache.clear();
});
