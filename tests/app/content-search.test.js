import { test } from "node:test";
import assert from "node:assert/strict";
import { createContentSearch } from "../../src/app/content-search.js";

const drawing = (name, sha = name) => ({ name, sha, folder: "", path: `${name}.excalidraw` });
const json = (text) => JSON.stringify({ elements: [{ type: "text", text }] });
function setup(entries = []) {
  const kept = new Map(entries), reads = [], writes = [];
  const store = { get: async (key) => { reads.push(key); return kept.get(key); }, put: async (key, value) => { writes.push(key); kept.set(key, value); } };
  return { kept, reads, writes, store, search: createContentSearch({ store }).search };
}

test("names and paths precede content, without duplicates, reading only locally kept blobs", async () => {
  const { search, reads, kept } = setup([["blob/a", json("École")], ["blob/b", json("école")], ["blob/bad", "broken"]]);
  const a = drawing("other", "a"), b = drawing("École", "b"), c = { ...drawing("path"), folder: "école" }, bad = drawing("bad"), absent = drawing("absent");
  assert.deepEqual(await search([a, bad, absent, b, c], " ECOLE "), [b, c, a]);
  assert.ok(reads.every((key) => key.startsWith("blob/") || key.startsWith("text-index/")));
  assert.equal(kept.get("text-index/a"), "École");
  assert.equal(kept.has("text-index/absent"), false);
  assert.equal(kept.has("text-index/bad"), false);
});

test("index is reused by sha across searches, including empty drawings; changed sha is not stale", async () => {
  const { search, kept, reads, store } = setup([["blob/a", json("old")], ["blob/empty", json("")]]);
  await search([drawing("a"), drawing("empty")], "old");
  kept.delete("blob/a");
  reads.length = 0;
  assert.deepEqual(await createContentSearch({ store }).search([drawing("a"), drawing("empty")], "old"), [drawing("a")]);
  assert.deepEqual(reads, ["text-index/a", "text-index/empty"]);
  reads.length = 0;
  assert.deepEqual(await search([drawing("a"), drawing("empty")], "old"), [drawing("a")]);
  assert.deepEqual(reads, []);
  assert.deepEqual(await search([drawing("a", "new")], "old"), []);
  assert.deepEqual(await search([drawing("a")], "new"), []);
});

test("the index is written before the search answers, so the next search reuses it", async () => {
  const { search, kept } = setup([["blob/a", json("école")]]);
  let written = false;
  const store = {
    get: async (key) => (key.startsWith("blob/") ? json("école") : kept.get(key)),
    put: async (key, value) => { await new Promise(setImmediate); kept.set(key, value); written = true; },
  };
  const searchAndWatch = createContentSearch({ store }).search;
  assert.deepEqual(await searchAndWatch([drawing("a")], "ecole"), [drawing("a")]);
  assert.equal(written, true);
  assert.equal(kept.get("text-index/a"), "école");
  assert.deepEqual(await search([drawing("a")], "ecole"), [drawing("a")]);
});

test("empty query does not read storage; cache failure retains name results and failed writes retain content", async () => {
  const { search, reads } = setup();
  const drawings = [drawing("a")];
  assert.deepEqual(await search(drawings, "  "), drawings);
  assert.deepEqual(reads, []);
  const broken = createContentSearch({ store: { get: async () => { throw Error("unavailable"); } } });
  assert.deepEqual(await broken.search([drawing("other"), drawing("École")], "ecole"), [drawing("École")]);
  const full = createContentSearch({ store: { get: async (key) => key.startsWith("blob/") ? json("école") : undefined, put: async () => { throw Error("full"); } } });
  assert.deepEqual(await full.search(drawings, "ecole"), drawings);
});
