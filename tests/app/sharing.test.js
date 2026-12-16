// The owner's side of share links: what a guest does reaches the drawing, and only where it should.
import { test } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import { createSharing } from "../../src/app/sharing.js";
import { createSpaceRecords } from "../../src/app/space-records.js";
import { createSpaceStorage } from "../../src/app/space-storage.js";
import { createCipher } from "../../src/adapters/crypto.js";
import { createFakeStorage } from "../fakes/fake-storage.js";
import { createManualClock, createTextEditor, createTestEngine } from "./helpers.js";
import { createSpaceServer } from "./space-server.js";

const cipher = createCipher();
const PLAN = "work/plan.excalidraw";

function setup() {
  const server = createSpaceServer();
  const fake = createFakeStorage({ [PLAN]: "v1" });
  const { engine, settle } = createTestEngine({ storage: fake.storage, clock: createManualClock(), editor: createTextEditor("") });
  const bases = new Map();
  const errors = [];
  let now = Date.now();
  const sharing = createSharing({
    storage: fake.storage, engine, cipher, spaces: server.client("alice"), records: createSpaceRecords({ storage: fake.storage }),
    bases: { load: (id) => structuredClone(bases.get(id) ?? {}), save: (id, base) => bases.set(id, base), drop: (id) => bases.delete(id) },
    onPulled: () => {}, onError: (err) => errors.push(err), now: () => now,
  });
  const guest = (record) => createSpaceStorage({ spaces: server.client(), cipher, space: record });
  const read = async (record) => {
    const storage = guest(record);
    const { entries } = await storage.list();
    return Object.fromEntries(await Promise.all(entries.map(async (e) => [e.path, await storage.read(e.sha)])));
  };
  const sync = async () => {
    await sharing.refresh({ all: true });
    await settle();
  };
  // The same person on another device: the same repository, nothing remembered of the links.
  const device = (kept = { load: () => ({}), save: () => {}, drop: () => {} }) => createSharing({
    storage: fake.storage, engine, cipher, spaces: server.client("alice"), records: createSpaceRecords({ storage: fake.storage }),
    bases: kept, onPulled: () => {}, onError: (err) => errors.push(err), now: () => now,
  });
  return { server, fake, sharing, guest, read, sync, settle, errors, bases, device, tick: (ms) => (now += ms) };
}

test("a link shows the drawing, then each save of it", async () => {
  const s = setup();
  const record = await s.sharing.create(PLAN, { mode: "read" });
  assert.deepEqual(await s.read(record), { "plan.excalidraw": "v1" });
  s.fake.externalWrite(PLAN, "v2");
  s.sharing.saved(PLAN);
  await s.settle();
  assert.deepEqual(await s.read(record), { "plan.excalidraw": "v2" });
  assert.deepEqual(s.errors, []);
});

test("a link with a chosen lifetime shows on every device and stops being published once expired", async () => {
  const DAY = 24 * 60 * 60 * 1000;
  const s = setup();
  const record = await s.sharing.create(PLAN, { mode: "read", comments: "anyone", expiresIn: DAY });
  assert.equal(typeof record.expiresAt, "number");
  assert.deepEqual(s.sharing.links(PLAN), [record]);
  assert.equal(s.sharing.commentSpaces(PLAN).includes(record), true);
  assert.equal(s.sharing.isShared(PLAN), true);
  // Another device reads the same date from the repository.
  const other = s.device();
  await other.refresh({ all: true });
  await s.settle();
  assert.equal(other.links(PLAN)[0].expiresAt, record.expiresAt);
  s.tick(DAY + 60_000);
  // Expired: still listed for the owner, no longer offered for comments, not published, never checked.
  assert.deepEqual(s.sharing.links(PLAN), [record]);
  assert.equal(s.sharing.commentSpaces(PLAN).includes(record), false);
  assert.equal(s.sharing.isShared(PLAN), false);
  const before = s.server.requests();
  s.fake.externalWrite(PLAN, "v2");
  s.sharing.saved(PLAN);
  await s.settle();
  await s.sharing.refresh({ all: true });
  await other.refresh({ all: true });
  assert.equal(s.server.requests(), before);
  assert.deepEqual(s.errors, []);
  // The owner removes it, and it leaves the list.
  await s.sharing.revoke(record.id);
  assert.deepEqual(s.sharing.links(PLAN), []);
});

test("a link made without a lifetime never records an expiry", async () => {
  const s = setup();
  const record = await s.sharing.create(PLAN, { mode: "read" });
  assert.equal("expiresAt" in record, false);
  assert.equal("expiresAt" in (await s.sharing.links(PLAN))[0], false);
});

test("a guest's change reaches the drawing; their conflict copy lands beside it; their file names are not followed", async () => {
  const s = setup();
  const record = await s.sharing.create(PLAN, { mode: "edit" });
  const theirs = s.guest(record);
  const [entry] = (await theirs.list()).entries;
  await theirs.write(entry.path, "by guest", entry.sha);
  await theirs.write("plan (conflit 2026-01-01 10h00m00s).excalidraw", "late edit", undefined);
  await theirs.write("anything.excalidraw", "chosen by the guest", undefined);
  await s.sync();
  assert.equal(s.fake.textAt(PLAN), "by guest");
  const files = s.fake.paths().filter((p) => p.endsWith(".excalidraw"));
  assert.ok(files.every((p) => p === PLAN || p.startsWith("work/plan (conflit")), files.join());
  assert.deepEqual(files.map((p) => s.fake.textAt(p)).sort(), ["by guest", "chosen by the guest", "late edit"]);
  assert.deepEqual(s.errors, []);
});

test("a move keeps the link; a deletion ends it and the drawing does not come back", async () => {
  const s = setup();
  const record = await s.sharing.create(PLAN, { mode: "read" });
  const { entries, base } = await s.fake.storage.list();
  const sha = entries.find((e) => e.path === PLAN).sha;
  await s.fake.storage.apply([{ path: "work/new.excalidraw", sha }, { path: PLAN, sha: null }], base, "move");
  await s.sharing.moved(PLAN, "work/new.excalidraw");
  assert.equal(s.sharing.links("work/new.excalidraw").length, 1);

  s.server.setDown(true); // revoked later, and never published meanwhile
  const listing = await s.fake.storage.list();
  await s.fake.storage.apply([{ path: "work/new.excalidraw", sha: null }], listing.base, "delete work/new.excalidraw");
  await s.sharing.deleted("work/new.excalidraw");
  s.server.setDown(false);
  await s.sync();
  assert.ok(!s.fake.paths().includes("work/new.excalidraw"));
  await assert.rejects(s.read(record), /error\.shareGone/);
});

test("when publishing fails, no space is left behind", async () => {
  const s = setup();
  s.server.failAfter(1); // the space is created, its content never arrives
  await assert.rejects(s.sharing.create(PLAN, { mode: "read" }), /error\.serverOffline/);
  assert.equal(s.sharing.links(PLAN).length, 0);
});

test("a server that drops the shared copy leaves the drawing, and the owner is told", async () => {
  const s = setup();
  const record = await s.sharing.create(PLAN, { mode: "edit" });
  await s.server.drop(record.id, "main");
  await s.sync();
  assert.equal(s.fake.textAt(PLAN), "v1");
  assert.deepEqual(s.errors.map((e) => e.key), ["error.shareUnavailable"]);
});

test("a guest's deletion of the shared drawing is written over, never followed", async () => {
  const s = setup();
  const record = await s.sharing.create(PLAN, { mode: "edit" });
  const theirs = s.guest(record);
  const [entry] = (await theirs.list()).entries;
  await theirs.remove(entry.path, entry.sha);
  await s.sync();
  assert.equal(s.fake.textAt(PLAN), "v1");
  assert.deepEqual(await s.read(record), { "plan.excalidraw": "v1" });
  assert.deepEqual(s.errors, []);
});

test("a guest's deletion of a conflict copy leaves the file, and is taken in once", async () => {
  const s = setup();
  const record = await s.sharing.create(PLAN, { mode: "edit" });
  const theirs = s.guest(record);
  const copy = "plan (conflit 2026-01-01 10h00m00s).excalidraw";
  await theirs.list();
  await theirs.write(copy, "late edit", undefined);
  await s.sync();
  const { entries } = await theirs.list();
  await theirs.remove(copy, entries.find((e) => e.path === copy).sha);
  await s.sync();
  assert.equal(s.fake.textAt(`work/${copy}`), "late edit");
  const before = s.server.requests();
  await s.sharing.refresh();
  await s.settle();
  assert.equal(s.server.requests() - before, 1); // one look, nothing left to publish
  assert.deepEqual([(await theirs.list()).entries.length, s.errors], [1, []]);
});

test("private notes: made once on the first call, listed with the links, carried by a move, ended with the drawing", async () => {
  const s = setup();
  await s.sharing.load();
  assert.equal(s.sharing.notes(PLAN), undefined);
  const [first, second] = await Promise.all([s.sharing.startNotes(PLAN), s.sharing.startNotes(PLAN)]);
  assert.equal(first.id, second.id);
  assert.equal(first.kind, "notes");
  assert.equal(s.sharing.links(PLAN).length, 0); // not a link: nothing to copy, nothing shown in the share window
  assert.equal(s.sharing.isShared(PLAN), false);
  await s.sharing.create(PLAN, { mode: "read", comments: "anyone" });
  assert.deepEqual(s.sharing.commentSpaces(PLAN).map((r) => r.kind).sort(), ["notes", "share"]);

  await s.sharing.moved(PLAN, "work/new.excalidraw");
  assert.equal(s.sharing.notes("work/new.excalidraw").id, first.id);
  assert.equal(s.sharing.notes(PLAN), undefined);

  await s.sharing.deleted("work/new.excalidraw");
  assert.equal(s.sharing.notes("work/new.excalidraw"), undefined);
  await assert.rejects(s.server.client("alice").describe(first.id), /error\.shareGone/);
});

test("a device that does not remember a view-only link publishes its drawing, never takes the older copy back", async () => {
  const s = setup();
  const record = await s.sharing.create(PLAN, { mode: "read" });
  await s.settle();
  s.bases.clear();
  s.fake.externalWrite(PLAN, "v2");
  await s.sync();
  assert.equal(s.fake.textAt(PLAN), "v2");
  assert.deepEqual(s.fake.paths().filter((p) => p.includes("conflit")), []);
  assert.deepEqual(await s.read(record), { "plan.excalidraw": "v2" });
});

test("deleting a drawing ends a link made on another device since this one last looked", async () => {
  const s = setup();
  const other = s.device();
  await other.load();
  const record = await s.sharing.create(PLAN, { mode: "read" });
  await s.settle();
  await other.deleted(PLAN);
  await assert.rejects(s.read(record), { key: "error.shareGone" });
});

test("a view-only link that failed once on a new device still does not take the older copy back", async () => {
  const s = setup();
  const record = await s.sharing.create(PLAN, { mode: "read" });
  await s.settle();
  s.bases.clear();
  s.fake.externalWrite(PLAN, "v2");
  const { read, list } = s.fake.storage;
  const drawing = (await list()).entries.find((e) => e.path === PLAN).sha;
  s.fake.storage.read = async (sha) => {
    if (sha !== drawing) return read(sha);
    s.fake.storage.read = read;
    throw new Error("no network");
  };
  await s.sync();
  await s.sync();
  assert.equal(s.errors.length, 1);
  assert.equal(s.fake.textAt(PLAN), "v2");
  assert.deepEqual(await s.read(record), { "plan.excalidraw": "v2" });
});

test("a view-only copy another device published since is written over, never pulled back", async () => {
  for (const latest of ["v3", "v1"]) { // a newer drawing, or one put back as it was
    const s = setup();
    const record = await s.sharing.create(PLAN, { mode: "read" });
    const other = s.device();
    await other.load();
    s.fake.externalWrite(PLAN, "v2");
    other.saved(PLAN);
    await s.settle();
    s.fake.externalWrite(PLAN, latest); // written without publishing: an assistant, a closed tab
    await s.sync();
    assert.equal(s.fake.textAt(PLAN), latest);
    assert.deepEqual(s.fake.paths().filter((p) => p.includes("conflit")), [], latest);
    assert.deepEqual(await s.read(record), { "plan.excalidraw": latest });
  }
});

test("a drawing restored on a device that had not seen its link updates the link", async () => {
  const s = setup();
  const other = s.device();
  await other.load();
  const record = await s.sharing.create(PLAN, { mode: "read" });
  s.fake.externalWrite(PLAN, "restored");
  await other.restored([PLAN]);
  await s.settle();
  assert.deepEqual(await s.read(record), { "plan.excalidraw": "restored" });
});

test("a drawing that went missing is still brought back from its view-only link", async () => {
  const s = setup();
  await s.sharing.create(PLAN, { mode: "read" });
  const { base } = await s.fake.storage.list();
  await s.fake.storage.apply([{ path: PLAN, sha: null }], base, "removed behind Skizz");
  await s.sync();
  assert.deepEqual(s.errors, []);
  assert.equal(s.fake.textAt(PLAN), "v1");
});

test("whatever two devices do, a view-only link never writes the drawing", async () => {
  const step = fc.record({
    device: fc.nat(1),
    op: fc.constantFrom("save", "write", "sync", "forget"), // save publishes; write is an assistant or a closed tab
    text: fc.constantFrom("v1", "v2", "v3"),
  });
  await fc.assert(fc.asyncProperty(fc.array(step, { maxLength: 12 }), async (steps) => {
    const s = setup();
    const memory = new Map();
    const second = s.device({ load: (id) => structuredClone(memory.get(id) ?? {}), save: (id, base) => memory.set(id, base), drop: (id) => memory.delete(id) });
    const record = await s.sharing.create(PLAN, { mode: "read" });
    await second.load();
    let written = "v1";
    for (const { device, op, text } of steps) {
      const sharing = [s.sharing, second][device];
      if (op === "save" || op === "write") s.fake.externalWrite(PLAN, (written = text));
      if (op === "save") sharing.saved(PLAN);
      if (op === "sync") await sharing.refresh({ all: true });
      if (op === "forget") [s.bases, memory][device].clear();
      await s.settle();
      assert.equal(s.fake.textAt(PLAN), written);
    }
    await s.sync();
    assert.deepEqual(await s.read(record), { "plan.excalidraw": written });
    assert.deepEqual([s.errors, s.fake.paths().filter((p) => p.includes("conflit"))], [[], []]);
  }), { numRuns: 100 });
});
