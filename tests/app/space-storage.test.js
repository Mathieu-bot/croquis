// A space as a storage: the write rules of the storage contract, and nothing readable on the server (F6).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createSpaceStorage } from "../../src/app/space-storage.js";
import { createCipher } from "../../src/adapters/crypto.js";
import { ConflictError } from "../../src/ports/storage.js";
import { createSpaceServer, lying } from "./space-server.js";

const cipher = createCipher();

async function shared() {
  const server = createSpaceServer();
  const owner = server.client("alice");
  const key = cipher.newKey();
  const writeToken = await cipher.tokenFor(key, "write");
  const { id } = await owner.create({ kind: "share", mode: "edit", comments: "off", writeToken });
  const mine = createSpaceStorage({ spaces: owner, cipher, space: { id, key } });
  const guest = createSpaceStorage({ spaces: server.client(), cipher, space: { id, key, writeToken } });
  return { server, owner, id, key, mine, guest };
}

test("what one side writes the other reads, and a stale write changes nothing", async () => {
  const { mine, guest } = await shared();
  const v1 = await mine.write("plans/secret-plan.excalidraw", "first", undefined);
  assert.equal(v1, "main:1");
  const [entry] = (await guest.list()).entries;
  assert.deepEqual([entry.path, await guest.read(entry.sha)], ["plans/secret-plan.excalidraw", "first"]);
  const v2 = await guest.write(entry.path, "guest", entry.sha);
  await assert.rejects(mine.write(entry.path, "owner, late", v1), ConflictError);
  await assert.rejects(mine.write(entry.path, "again", undefined), ConflictError);
  await mine.list();
  assert.equal(await mine.read(v2), "guest");
});

test("a removed document leaves the listing, and a stale removal is refused", async () => {
  const { mine, guest } = await shared();
  const v1 = await mine.write("a.excalidraw", "a", undefined);
  await guest.list();
  await guest.write("a.excalidraw", "a2", v1);
  await assert.rejects(mine.remove("a.excalidraw", v1), ConflictError);
  const [entry] = (await mine.list()).entries;
  await mine.remove(entry.path, entry.sha);
  assert.deepEqual((await guest.list()).entries, []);
});

test("neither the drawing, its name nor the key leaves the device", async () => {
  const { server, mine, key } = await shared();
  await mine.write("plans/secret-plan.excalidraw", "a very secret drawing", undefined);
  const wire = server.sent.map((body) => Buffer.from(body).toString("latin1")).join("\n");
  for (const secret of ["secret", "plans/", key]) assert.ok(!wire.includes(secret), secret);
});

test("a path that would escape the drawings is never listed", async () => {
  const { mine, guest } = await shared();
  await mine.write("a.excalidraw", "a", undefined);
  await guest.list();
  for (const path of [".skizz/identity.json", "../x.excalidraw", ".hidden/x.excalidraw", "/x.excalidraw", "x.html"]) {
    await guest.write(path, "evil", undefined);
  }
  assert.deepEqual((await mine.list()).entries.map((e) => e.path), ["a.excalidraw"]);
});

test("an unreachable or refusing server says so", async () => {
  const { server, owner, id, mine } = await shared();
  server.setDown(true);
  await assert.rejects(mine.list(), /error\.serverOffline/);
  server.setDown(false);
  await assert.rejects(server.client("bob", 2).destroy(id), /error\.shareRefused/);
  await owner.destroy(id);
  await assert.rejects(mine.list(), /error\.shareGone/);
});

test("an older sealed copy served as the newest version does not open", async () => {
  const { server, id, key, mine, owner } = await shared();
  await mine.write("a.excalidraw", "old", undefined);
  const old = await owner.readDoc(id, "main");
  await mine.write("a.excalidraw", "new", "main:1");
  const spaces = lying(server.client("alice"));
  spaces.change = (doc) => ({ ...doc, version: 3 });
  spaces.served.set("main", { ...old, version: 3 });
  assert.deepEqual((await createSpaceStorage({ spaces, cipher, space: { id, key } }).list()).entries, []);
});

test("a version older than one already seen is refused", async () => {
  const { server, id, key, mine, owner } = await shared();
  await mine.write("a.excalidraw", "old", undefined);
  const old = await owner.readDoc(id, "main");
  const spaces = lying(server.client("alice"));
  const seen = createSpaceStorage({ spaces, cipher, space: { id, key } });
  await mine.write("a.excalidraw", "new", "main:1");
  await seen.list();
  spaces.change = (doc) => ({ ...doc, version: 1 });
  spaces.served.set("main", old);
  assert.deepEqual((await seen.list()).entries.map((e) => e.sha), ["main:2"]);
});

test("only a sealed deletion counts as one", async () => {
  const { server, id, key, mine, guest } = await shared();
  const v1 = await mine.write("a.excalidraw", "a", undefined);
  const spaces = lying(server.client("alice"));
  spaces.change = (doc) => ({ ...doc, deleted: true });
  assert.deepEqual([...(await createSpaceStorage({ spaces, cipher, space: { id, key } }).list()).gone], []);
  await mine.remove("a.excalidraw", v1);
  const listing = await guest.list();
  assert.deepEqual([listing.entries, [...listing.gone]], [[], [["main", 2]]]);
});
