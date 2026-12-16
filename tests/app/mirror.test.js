// A space and a storage kept alike: one test per rule, then random edits on both sides with failures (F7, F9).
import { test } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import { createSpaceStorage } from "../../src/app/space-storage.js";
import { mirror } from "../../src/app/mirror.js";
import { shareView } from "../../src/app/sharing.js";
import { createCipher } from "../../src/adapters/crypto.js";
import { createFakeStorage } from "../fakes/fake-storage.js";
import { createSpaceServer, lying } from "./space-server.js";

const cipher = createCipher();
const DIR = "shared/team/";
const view = { toFile: (p) => DIR + p, toDoc: (p) => (p.startsWith(DIR) ? p.slice(DIR.length) : null) };
const at = (name) => `${name}.excalidraw`;

async function setup(files = {}) {
  const server = createSpaceServer();
  const spaces = server.client("alice");
  const key = cipher.newKey();
  const { id } = await spaces.create({ kind: "share", mode: "read", comments: "off" });
  const space = () => createSpaceStorage({ spaces, cipher, space: { id, key } });
  const fake = createFakeStorage(Object.fromEntries(Object.entries(files).map(([n, text]) => [DIR + at(n), text])));
  const base = {};
  let second = 0;
  const sync = () => mirror({ space: space(), storage: fake.storage, view, base, now: () => new Date(2026, 11, 1, 0, 0, second++) });

  // What the others do in the space, and what this user does in their storage.
  const them = {
    async set(name, text) {
      const s = space();
      const entry = (await s.list()).entries.find((e) => e.path === at(name));
      await s.write(at(name), text, entry?.sha);
    },
    async remove(name) {
      const s = space();
      const entry = (await s.list()).entries.find((e) => e.path === at(name));
      if (entry) await s.remove(entry.path, entry.sha);
    },
    async files() {
      const s = space();
      const { entries } = await s.list();
      return Object.fromEntries(await Promise.all(entries.map(async (e) => [e.path, await s.read(e.sha)])));
    },
  };
  const mine = {
    set: (name, text) => fake.externalWrite(DIR + at(name), text),
    async remove(name) {
      const { entries, base: from } = await fake.storage.list();
      if (entries.some((e) => e.path === DIR + at(name))) await fake.storage.apply([{ path: DIR + at(name), sha: null }], from, `delete ${DIR + at(name)}`);
    },
    files: () => Object.fromEntries(fake.paths().map((p) => [p.slice(DIR.length), fake.textAt(p)])),
  };
  return { server, id, key, fake, base, sync, them, mine };
}

const sameOnBothSides = async ({ mine, them }, expected) => {
  assert.deepEqual(mine.files(), expected);
  assert.deepEqual(await them.files(), expected);
};

test("a new drawing goes across, either way; a change follows it", async () => {
  const s = await setup({ mine: "m1" });
  await s.them.set("theirs", "t1");
  await s.sync();
  await sameOnBothSides(s, { [at("mine")]: "m1", [at("theirs")]: "t1" });
  s.mine.set("mine", "m2");
  await s.them.set("theirs", "t2");
  await s.sync();
  await sameOnBothSides(s, { [at("mine")]: "m2", [at("theirs")]: "t2" });
});

test("changed on both sides, or created apart under one name: both are kept", async () => {
  const s = await setup({ a: "a1" });
  await s.sync();
  s.mine.set("a", "mine");
  await s.them.set("a", "theirs");
  s.mine.set("b", "my b");
  await s.them.set("b", "their b");
  const { conflicts } = await s.sync();
  assert.equal(conflicts, 2);
  const files = s.mine.files();
  assert.deepEqual([files[at("a")], files[at("b")]], ["theirs", "their b"]);
  assert.deepEqual(Object.values(files).sort(), ["mine", "my b", "their b", "theirs"]);
  await sameOnBothSides(s, files);
});

test("a deletion follows, unless the other side changed the drawing", async () => {
  const s = await setup({ a: "a", b: "b", c: "c", d: "d" });
  await s.sync();
  await s.mine.remove("a");
  await s.them.remove("b");
  await s.mine.remove("c");
  await s.them.set("c", "c, changed by them");
  await s.them.remove("d");
  s.mine.set("d", "d, changed here");
  await s.sync();
  await s.sync();
  await sameOnBothSides(s, { [at("c")]: "c, changed by them", [at("d")]: "d, changed here" });
});

test("an unreadable or ill-named document, or an incomplete listing, deletes nothing", async () => {
  const s = await setup({ a: "a" });
  await s.sync();
  // Someone with the right to write puts garbage in place of the drawing.
  await s.server.client("alice").writeDoc(s.id, "main", Uint8Array.of(9, 9, 9), 1);
  await s.sync();
  assert.deepEqual(s.mine.files(), { [at("a")]: "a" });
  const list = s.fake.storage.list;
  s.fake.storage.list = async () => ({ ...(await list()), complete: false });
  await assert.rejects(s.sync(), /error\.shareUnavailable/);
});

test("whatever happens on both sides, with failures, nothing changed is lost and both end alike", async () => {
  const name = fc.constantFrom("a", "b", "c");
  const step = fc.oneof(
    fc.record({ op: fc.constantFrom("mySet", "theirSet", "myRemove", "theirRemove"), name }),
    fc.record({ op: fc.constant("sync"), failAfter: fc.option(fc.nat(8), { nil: undefined }), repoFails: fc.boolean() }),
  );
  await fc.assert(
    fc.asyncProperty(fc.array(step, { maxLength: 14 }), async (steps) => {
      const s = await setup();
      let n = 0;
      const unsynced = new Set(); // contents written on one side and not yet copied to the other

      async function run({ failAfter, repoFails } = {}) {
        if (repoFails) s.fake.failNext("network");
        s.server.failAfter(failAfter ?? Infinity);
        await s.sync().catch(() => {});
        s.server.failAfter(Infinity);
        s.fake.clearFailures();
        const here = Object.values(s.mine.files());
        const there = Object.values(await s.them.files());
        for (const text of unsynced) {
          assert.ok(here.includes(text) || there.includes(text), `lost ${text}`);
          if (here.includes(text) && there.includes(text)) unsynced.delete(text);
        }
      }

      for (const { op, name: file, ...failures } of steps) {
        if (op === "sync") await run(failures);
        else {
          // A side replacing or deleting its own content gives that content up.
          const old = op.startsWith("my") ? s.mine.files()[at(file)] : (await s.them.files())[at(file)];
          unsynced.delete(old);
          const text = `${op}${n++}`;
          if (op === "mySet") s.mine.set(file, text);
          else if (op === "theirSet") await s.them.set(file, text);
          else if (op === "myRemove") await s.mine.remove(file);
          else await s.them.remove(file);
          if (op.endsWith("Set")) unsynced.add(text);
        }
      }
      for (let i = 0; i < 4; i++) await run();
      assert.deepEqual(await s.them.files(), s.mine.files());
      assert.deepEqual([...unsynced], []);
    }),
    { numRuns: 300 },
  );
});

// A mirror whose server may lie, after "a" reached both sides.
async function synced() {
  const server = createSpaceServer();
  const spaces = lying(server.client("alice"));
  const key = cipher.newKey();
  const { id } = await spaces.create({ kind: "share", mode: "read", comments: "off" });
  const fake = createFakeStorage({ [DIR + at("a")]: "v1" });
  const base = {};
  const sync = () => mirror({ space: createSpaceStorage({ spaces, cipher, space: { id, key } }), storage: fake.storage, view, base });
  await sync();
  return { spaces, id, key, fake, base, sync };
}

test("a drawing the server calls deleted, or leaves out, stays", async () => {
  const s = await synced();
  for (const lie of [(doc) => ({ ...doc, deleted: true }), () => null]) {
    s.spaces.change = lie;
    await s.sync();
    assert.equal(s.fake.textAt(DIR + at("a")), "v1");
  }
});

test("an older version served again is never pulled over a newer drawing", async () => {
  const s = await synced();
  const old = await s.spaces.readDoc(s.id, "main");
  s.fake.externalWrite(DIR + at("a"), "v2");
  await s.sync();
  s.spaces.served.set("main", old);
  s.spaces.change = (doc) => ({ ...doc, version: old.version });
  await s.sync();
  s.spaces.change = (doc) => ({ ...doc, version: 9 });
  s.spaces.served.set("main", { ...old, version: 9 });
  await s.sync();
  assert.equal(s.fake.textAt(DIR + at("a")), "v2");
});

test("a deleted drawing served again by the server does not come back", async () => {
  const s = await synced();
  const old = await s.spaces.readDoc(s.id, "main");
  const { base } = await s.fake.storage.list();
  await s.fake.storage.apply([{ path: DIR + at("a"), sha: null }], base, "delete");
  await s.sync();
  s.spaces.served.set("main", old);
  s.spaces.change = (doc) => ({ ...doc, version: old.version, deleted: false });
  await s.sync();
  assert.deepEqual(s.fake.paths(), []);
});

test("a deletion of a drawing never seen here is remembered, so it cannot be served alive later", async () => {
  const s = await synced();
  const space = createSpaceStorage({ spaces: s.spaces, cipher, space: { id: s.id, key: s.key } });
  await space.list();
  const born = await space.write(at("b"), "b", undefined);
  const docId = born.slice(0, born.lastIndexOf(":"));
  const alive = await s.spaces.readDoc(s.id, docId);
  await space.remove(at("b"), born);
  await s.sync();
  s.spaces.served.set(docId, alive);
  s.spaces.change = (doc) => (doc.docId === docId ? { ...doc, version: alive.version } : doc);
  await s.sync();
  assert.deepEqual(s.fake.paths().filter((p) => p.endsWith(".excalidraw")), [DIR + at("a")]);
});

test("a deletion carrying the version this device already holds is a fork, and removes nothing", async () => {
  const s = await synced();
  s.fake.externalWrite(DIR + at("a"), "v2");
  await s.sync();
  const bytes = await cipher.seal(s.key, `${s.id}/main/2`, new TextEncoder().encode(JSON.stringify({ deleted: true })));
  s.spaces.served.set("main", { version: 2, bytes });
  await s.sync();
  assert.equal(s.fake.textAt(DIR + at("a")), "v2");
});

test("a version number that moved with the same content is not a conflict", async () => {
  const s = await setup({ a: "a1" });
  await s.sync();
  await s.them.set("a", "a1"); // sealed again, unchanged, as when a new key is set
  s.mine.set("a", "a2");
  const { conflicts } = await s.sync();
  assert.equal(conflicts, 0);
  await sameOnBothSides(s, { [at("a")]: "a2" });
});

test("a conflict copy whose sending failed reaches the guests later, whatever the view shows; no other file does", async () => {
  for (const lost of ["request", "reply"]) {
    const server = createSpaceServer();
    const spaces = server.client("alice");
    const key = cipher.newKey();
    const { id } = await spaces.create({ kind: "share", mode: "edit", writeToken: "w".repeat(43), comments: "off" });
    const space = () => createSpaceStorage({ spaces, cipher, space: { id, key } });
    const fake = createFakeStorage({ "w/plan.excalidraw": "v1", "w/plan (conflit 2020-01-01 00h00m00s).excalidraw": "private" });
    const base = {};
    let cut = false;
    const run = () => {
      const real = space();
      const write = async (path, ...args) => {
        const failing = cut && path.includes("conflit");
        if (failing && lost === "request") throw new Error("offline");
        const sha = await real.write(path, ...args);
        if (failing) throw new Error("offline");
        return sha;
      };
      return mirror({ space: { ...real, write }, storage: fake.storage, view: shareView("w/plan.excalidraw"), base, deletes: false, now: () => new Date(2026, 11, 1) });
    };
    await run();
    const guest = space();
    const [shared] = (await guest.list()).entries;
    await guest.write(shared.path, "theirs", shared.sha);
    fake.externalWrite("w/plan.excalidraw", "mine");
    cut = true;
    await assert.rejects(run(), /offline/);
    cut = false;
    await run();
    await run();
    const seen = space();
    const { entries } = await seen.list();
    const texts = await Promise.all(entries.map((e) => seen.read(e.sha)));
    assert.deepEqual(texts.sort(), ["mine", "theirs"], lost);
    assert.equal(fake.paths().length, 3, lost); // the drawing, the new copy, the old one
  }
});

test("a copy the server keeps refusing holds nothing else back, and is forgotten once its file is gone", async () => {
  const s = await setup({ a: "a1" });
  await s.sync();
  const gone = `${DIR}a (conflit 2020-01-01 00h00m00s).excalidraw`;
  const stuck = `${DIR}refused.excalidraw`;
  s.fake.externalWrite(stuck, "too big");
  s.base[`new:${stuck}`] = { path: stuck, version: 0, sha: "x" };
  s.base[`new:${gone}`] = { path: gone, version: 0, sha: "x" };
  await s.them.set("theirs", "t1");
  const real = createSpaceStorage;
  const space = () => {
    const inner = real({ spaces: s.server.client("alice"), cipher, space: { id: s.id, key: s.key } });
    return { ...inner, write: async (path, ...args) => { if (path === at("refused")) throw new Error("quota_full"); return inner.write(path, ...args); } };
  };
  await assert.rejects(mirror({ space: space(), storage: s.fake.storage, view, base: s.base }), /quota_full/);
  assert.equal(s.mine.files()[at("theirs")], "t1");
  assert.ok(!(`new:${gone}` in s.base));
  assert.ok(`new:${stuck}` in s.base);
});
