// A space and a storage kept alike: one test per rule, then random edits on both sides with failures (F7, F9).
import { test } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import { createSpaceStorage } from "../../src/app/space-storage.js";
import { mirror } from "../../src/app/mirror.js";
import { createCipher } from "../../src/adapters/crypto.js";
import { createFakeStorage } from "../fakes/fake-storage.js";
import { createSpaceServer } from "./space-server.js";

const cipher = createCipher();
const DIR = "shared/team/";
const view = { toFile: (p) => DIR + p, toDoc: (p) => (p.startsWith(DIR) ? p.slice(DIR.length) : null) };
const at = (name) => `${name}.excalidraw`;

async function setup(files = {}) {
  const server = createSpaceServer();
  const spaces = server.client("alice");
  const key = cipher.newKey();
  const id = await spaces.create({ kind: "share", mode: "read", comments: "off" });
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
  return { server, id, fake, base, sync, them, mine };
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
