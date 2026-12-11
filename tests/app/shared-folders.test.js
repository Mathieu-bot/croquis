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

function person(server, login, id, files = {}, spaces = server.client(login, id)) {
  const fake = createFakeStorage(files);
  const { engine, settle } = createTestEngine({ storage: fake.storage, clock: createManualClock(), editor: createTextEditor("") });
  const bases = new Map();
  const errors = [];
  const folders = createSharedFolders({
    storage: fake.storage, engine, cipher, spaces, records: createSpaceRecords({ storage: fake.storage }),
    bases: { load: (key) => structuredClone(bases.get(key) ?? {}), save: (key, base) => bases.set(key, base), drop: (key) => bases.delete(key) },
    onPulled: () => {}, onError: (err) => errors.push(err),
  });
  return {
    id, fake, folders, errors, spaces,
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

// A malicious server: `tamper` changes what it tells this client about a folder.
function lying(server, login = "alice", id = 1) {
  const spaces = server.client(login, id);
  const liar = { ...spaces, tamper: (meta) => meta };
  liar.describe = async (spaceId) => liar.tamper(await spaces.describe(spaceId));
  return liar;
}
const swapMember = (id, lie) => (meta) => ({ ...meta, members: meta.members.map((m) => (m.id === id ? { ...m, ...lie } : m)) });

async function team(aliceSpaces) {
  const server = createSpaceServer();
  const alice = person(server, "alice", 1, { "team/plan.excalidraw": "v1", "private.excalidraw": "mine only" }, aliceSpaces?.(server));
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

test("a new invitation replaces the old one", async () => {
  const { server, alice, record } = await team();
  const old = link(alice, record);
  await alice.folders.renewInvitation(record);
  const carol = person(server, "carol", 3);
  await assert.rejects(carol.folders.join(old), { key: "error.shareRefused" });
  assert.ok(await carol.folders.join(link(alice, alice.folders.at("team"))));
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

// The network drops right after the new key went out, before the documents are sealed again.
function cutAfterRotation(server) {
  const spaces = server.client("alice", 1);
  const update = async (id, patch) => {
    await spaces.update(id, patch);
    if (patch.epoch) server.setDown(true);
  };
  return { ...spaces, update };
}

test("a removed member reads nothing more; the others go on with a new key, even if the change was cut short", async () => {
  const { server, alice, bob, record } = await team(cutAfterRotation);
  const carol = person(server, "carol", 3);
  await carol.folders.join(link(alice, record));
  await alice.sync();
  await assert.rejects(alice.folders.remove(record, bob.id), /error\.serverOffline/);
  assert.ok(alice.folders.at("team").rotating);
  server.setDown(false);
  await alice.sync(); // finishes the rotation
  assert.equal(alice.folders.at("team").rotating, undefined);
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

// The new key for each member, as the owner sent it at the last rotation.
const lastWrapped = (server) => server.sent.filter((body) => typeof body === "string").map((body) => JSON.parse(body)).findLast((body) => body.wrappedKeys).wrappedKeys;

// Alice's client, which calls `cut` once, right after the server removed a member.
const cutAfterRemoval = (cut) => (server) => {
  const spaces = server.client("alice", 1);
  let pending = cut;
  const removeMember = async (id, userId) => {
    await spaces.removeMember(id, userId);
    pending?.();
    pending = null;
  };
  return { ...spaces, removeMember };
};

for (const [what, cut] of [["the server", (t) => t.server.setDown(true)], ["the owner's storage", (t) => t.alice.fake.failNext("network")]]) {
  test(`a removed member cannot come back with the old invitation when ${what} fails during the removal`, async () => {
    const t = await team(cutAfterRemoval(() => cut(t)));
    const { server, alice, bob, record } = t;
    await alice.sync();
    await assert.rejects(alice.folders.remove(record, bob.id));
    server.setDown(false);
    await assert.rejects(bob.folders.join(link(alice, record)), /error\.shareRefused/);
    await alice.sync(); // finishes the removal
    assert.deepEqual(Object.keys(lastWrapped(server)), [String(alice.id)]);
    assert.deepEqual((await alice.folders.describe(alice.folders.at("team"))).members.map((m) => m.login), ["alice"]);
  });
}

test("a public key the server swaps gets no new key, and the owner is told to invite that member again", async () => {
  const { server, alice, bob, record } = await team(lying);
  const carol = person(server, "carol", 3);
  await carol.folders.join(link(alice, record));
  await alice.sync(); // carol's key is pinned
  const mallory = await cipher.newIdentity();
  alice.spaces.tamper = swapMember(carol.id, { publicKey: mallory.publicKey });
  await alice.folders.remove(record, bob.id);
  assert.deepEqual(Object.keys(lastWrapped(server)), [String(alice.id)]);
  const members = (await alice.folders.describe(alice.folders.at("team"))).members;
  assert.deepEqual(members.map((m) => [m.login, m.doubtful]), [["alice", false], ["carol", true]]);
  alice.set("team/plan.excalidraw", "after bob left");
  await alice.sync();
  await carol.sync();
  assert.equal(carol.drawings()["shared/team/plan.excalidraw"], "v1");
});

test("a key the owner has not pinned yet counts only with its own proof, not one copied from another member", async () => {
  const { server, alice, bob, record } = await team(lying);
  const carol = person(server, "carol", 3);
  await carol.folders.join(link(alice, record));
  const { members } = await server.client("bob", 2).describe(record.id);
  const ofBob = members.find((m) => m.id === bob.id);
  alice.spaces.tamper = swapMember(carol.id, { publicKey: ofBob.publicKey, proof: ofBob.proof });
  await alice.sync();
  assert.deepEqual((await alice.folders.describe(alice.folders.at("team"))).members.map((m) => m.doubtful), [false, false, true]);
  await alice.folders.remove(record, bob.id);
  assert.deepEqual(Object.keys(lastWrapped(server)), [String(alice.id)]);
});

test("a member back with a new key pair is trusted again once removed and invited anew", async () => {
  const { server, alice, bob, record } = await team();
  await alice.sync(); // bob's first key is pinned
  const again = person(server, "bob", bob.id); // another repository: another key pair
  await again.folders.join(link(alice, record));
  await alice.sync();
  const doubtful = async () => (await alice.folders.describe(alice.folders.at("team"))).members.map((m) => m.doubtful);
  assert.deepEqual(await doubtful(), [false, true]);
  await alice.folders.remove(alice.folders.at("team"), bob.id);
  await again.folders.join(link(alice, alice.folders.at("team")));
  await alice.sync();
  assert.deepEqual(await doubtful(), [false, false]);
  const carol = person(server, "carol", 3);
  await carol.folders.join(link(alice, alice.folders.at("team")));
  await alice.sync();
  await alice.folders.remove(alice.folders.at("team"), carol.id);
  assert.deepEqual(Object.keys(lastWrapped(server)).sort(), [String(alice.id), String(bob.id)]);
  alice.set("team/plan.excalidraw", "for the new bob");
  await alice.sync();
  await again.sync();
  assert.ok(Object.values(again.drawings()).includes("for the new bob"));
  assert.deepEqual([...alice.errors, ...again.errors], []);
});

test("a member who missed several key changes checks each one, and then reads on", async () => {
  const { server, alice, bob, record } = await team();
  const carol = person(server, "carol", 3);
  await carol.folders.join(link(alice, record));
  await alice.sync();
  await alice.folders.remove(record, bob.id);
  const dave = person(server, "dave", 4);
  await dave.folders.join(link(alice, alice.folders.at("team")));
  await alice.sync();
  await alice.folders.remove(alice.folders.at("team"), dave.id);
  await alice.sync();
  alice.set("team/plan.excalidraw", "two keys later");
  await alice.sync();
  await carol.sync();
  assert.equal(carol.drawings()["shared/team/plan.excalidraw"], "two keys later");
  assert.equal(carol.folders.at("shared/team").epoch, 3);
  assert.deepEqual([...alice.errors, ...carol.errors], []);
});

test("a new key the server forges for a member is refused, even with a real key proof", async () => {
  const { server, alice, bob, record } = await team();
  const carol = person(server, "carol", 3, {}, lying(server, "carol", 3));
  await carol.folders.join(link(alice, record));
  await alice.sync();
  await alice.folders.remove(record, bob.id);
  const { publicKey } = JSON.parse(carol.fake.textAt(".skizz/identity.json"));
  const forged = await cipher.wrapKey(publicKey, cipher.newKey()); // the server knows every public key
  carol.spaces.tamper = (meta) => ({ ...meta, rotations: meta.rotations.map((r) => ({ ...r, wrappedKey: forged })) });
  await carol.sync();
  assert.deepEqual(carol.errors.map((err) => err.key), ["error.keyRefused"]);
  assert.equal(carol.folders.at("shared/team").key, record.key);
  carol.spaces.tamper = (meta) => ({ ...meta, rotations: meta.rotations.map((r) => ({ ...r, keyProof: "p".repeat(43) })) });
  await carol.sync();
  assert.deepEqual(carol.errors.map((err) => err.key), ["error.keyRefused", "error.keyRefused"]);
  assert.equal(carol.folders.at("shared/team").epoch, 1);
});

test("a deletion made before a key change still reaches a member who was away", async () => {
  const { server, alice, bob, record } = await team();
  const carol = person(server, "carol", 3);
  await carol.folders.join(link(alice, record));
  await alice.sync();
  await alice.remove("team/plan.excalidraw");
  await alice.sync();
  await alice.folders.remove(record, carol.id);
  await alice.sync();
  await bob.sync();
  assert.deepEqual(bob.drawings(), {});
  assert.deepEqual([...alice.errors, ...bob.errors], []);
});
