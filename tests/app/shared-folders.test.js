// A folder shared between members: everyone sees every change, and nobody can lose it for the others.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createSharedFolders } from "../../src/app/shared-folders.js";
import { createSpaceRecords } from "../../src/app/space-records.js";
import { createCipher } from "../../src/adapters/crypto.js";
import { createFakeStorage } from "../fakes/fake-storage.js";
import { createManualClock, createTextEditor, createTestEngine } from "./helpers.js";
import { createSpaceServer } from "./space-server.js";

const cipher = createCipher();

function person(server, login, id, files = {}) {
  const fake = createFakeStorage(files);
  const { engine, settle } = createTestEngine({ storage: fake.storage, clock: createManualClock(), editor: createTextEditor("") });
  const bases = new Map();
  const errors = [];
  const folders = createSharedFolders({
    storage: fake.storage, engine, cipher, spaces: server.client(login, id), records: createSpaceRecords({ storage: fake.storage }),
    bases: { load: (key) => structuredClone(bases.get(key) ?? {}), save: (key, base) => bases.set(key, base), drop: (key) => bases.delete(key) },
    onPulled: () => {}, onError: (err) => errors.push(err),
  });
  return {
    id, fake, folders, errors,
    drawings: () => Object.fromEntries(fake.paths().filter((p) => p.endsWith(".excalidraw")).map((p) => [p, fake.textAt(p)])),
    async sync() {
      await folders.refresh();
      await settle();
    },
    set: (path, text) => fake.externalWrite(path, text),
    async remove(path) {
      const { base } = await fake.storage.list();
      await fake.storage.apply([{ path, sha: null }], base, `delete ${path}`);
    },
  };
}

const link = (owner, record) => {
  const [id, key, invite, name] = owner.folders.invitation(record).split(".");
  return { id, key, invite, name: decodeURIComponent(name) };
};

async function team() {
  const server = createSpaceServer();
  const alice = person(server, "alice", 1, { "team/plan.excalidraw": "v1", "private.excalidraw": "mine only" });
  const bob = person(server, "bob", 2);
  const record = await alice.folders.share("team");
  const there = await bob.folders.join(link(alice, record));
  return { server, alice, bob, record, there };
}

test("members see the folder's drawings, and only them; changes, new drawings and deletions follow", async () => {
  const { alice, bob, there } = await team();
  assert.equal(there, "shared/team");
  assert.deepEqual(bob.drawings(), { "shared/team/plan.excalidraw": "v1" });
  bob.set("shared/team/plan.excalidraw", "by bob");
  bob.set("shared/team/notes.excalidraw", "bob's notes");
  await bob.sync();
  await alice.sync();
  assert.equal(alice.drawings()["team/plan.excalidraw"], "by bob");
  assert.equal(alice.drawings()["team/notes.excalidraw"], "bob's notes");
  await alice.remove("team/notes.excalidraw");
  await alice.sync();
  await bob.sync();
  assert.deepEqual(bob.drawings(), { "shared/team/plan.excalidraw": "by bob" });
  assert.deepEqual([...alice.errors, ...bob.errors], []);
});

test("if the server vanishes, everyone keeps their drawings", async () => {
  const { server, alice, bob } = await team();
  server.setDown(true);
  bob.set("shared/team/plan.excalidraw", "written offline");
  await bob.sync();
  await alice.sync();
  assert.deepEqual(bob.drawings(), { "shared/team/plan.excalidraw": "written offline" });
  assert.equal(alice.drawings()["team/plan.excalidraw"], "v1");
});

test("a folder that vanished here, or that a member deletes, takes nothing from the others", async () => {
  const { alice, bob, there } = await team();
  const { base } = await bob.fake.storage.list();
  await bob.fake.storage.apply(bob.fake.paths().filter((p) => p.startsWith(`${there}/`)).map((path) => ({ path, sha: null })), base, `delete ${there}`);
  await bob.sync();
  await bob.folders.deleted(there);
  assert.deepEqual((await alice.folders.describe(alice.folders.at("team"))).members.map((m) => m.login), ["alice"]);
  await alice.sync();
  assert.equal(alice.drawings()["team/plan.excalidraw"], "v1");
});

test("a removed member reads nothing more; the others go on with a new key, even if the change was cut short", async () => {
  const { server, alice, bob, record } = await team();
  const carol = person(server, "carol", 3);
  await carol.folders.join(link(alice, record));
  server.failAfter(9); // the network drops while the documents are being sealed again
  await alice.folders.remove(record, bob.id).catch(() => {});
  server.failAfter(Infinity);
  await alice.sync();
  alice.set("team/plan.excalidraw", "after bob left");
  await alice.sync();
  await carol.sync();
  await bob.sync();
  assert.equal(carol.drawings()["shared/team/plan.excalidraw"], "after bob left");
  assert.equal(bob.drawings()["shared/team/plan.excalidraw"], "v1");
  assert.ok(bob.folders.isRefused(record.id));
  assert.deepEqual([...alice.errors, ...carol.errors], []);
});
