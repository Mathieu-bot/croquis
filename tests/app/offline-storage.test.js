// D15: drawings open, change and appear without a network, and reach the storage later without overwriting.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createOfflineStorage } from "../../src/app/offline-storage.js";
import { createWorkspace } from "../../src/app/workspace.js";
import { ConflictError } from "../../src/ports/storage.js";
import { UserError } from "../../src/domain/errors.js";
import { createFakeStorage } from "../fakes/fake-storage.js";
import { createManualClock, createTextEditor, createTestEngine } from "./helpers.js";

function setup() {
  const fake = createFakeStorage({ "a.excalidraw": "A1" });
  const network = { up: true };
  const remote = Object.fromEntries(Object.entries(fake.storage).map(([name, run]) => [name, async (...args) => {
    if (!network.up) throw new UserError("error.offline");
    return run(...args);
  }]));
  const kept = new Map();
  const store = {
    get: async (k) => kept.get(k),
    put: async (k, v) => void kept.set(k, v),
    delete: async (k) => void kept.delete(k),
    keys: async (prefix) => [...kept.keys()].filter((k) => k.startsWith(prefix)),
  };
  const storage = createOfflineStorage({ remote, store });
  const shaOf = async (path) => (await storage.list()).entries.find((e) => e.path === path)?.sha;
  return { fake, network, storage, shaOf };
}

test("a drawing read once opens offline, with its latest saved content", async () => {
  const { network, storage, shaOf } = setup();
  const sha = await storage.write("a.excalidraw", "A2", await shaOf("a.excalidraw"));
  network.up = false;
  assert.equal(await shaOf("a.excalidraw"), sha);
  assert.equal(await storage.read(sha), "A2");
});

test("edits made offline are listed, read back, and sent once online", async () => {
  const { fake, network, storage, shaOf } = setup();
  const first = await shaOf("a.excalidraw");
  network.up = false;
  const local = await storage.write("a.excalidraw", "A2", first);
  const again = await storage.write("a.excalidraw", "A3", local);
  await storage.write("b.excalidraw", "B1", undefined);
  assert.equal(await shaOf("a.excalidraw"), again);
  assert.equal(await storage.read(again), "A3");
  assert.equal(await storage.waiting(), 2);
  network.up = true;
  assert.deepEqual(await storage.sync(), { saved: 2, conflicts: 0 });
  assert.equal(fake.textAt("a.excalidraw"), "A3");
  assert.equal(fake.textAt("b.excalidraw"), "B1");
  assert.equal(await storage.waiting(), 0);
  // The drawing still open holds the local version id: its next save goes through.
  await storage.write("a.excalidraw", "A4", again);
  assert.equal(fake.textAt("a.excalidraw"), "A4");
});

test("an offline edit never overwrites another device's: both are kept", async () => {
  const { fake, network, storage, shaOf } = setup();
  const first = await shaOf("a.excalidraw");
  network.up = false;
  const local = await storage.write("a.excalidraw", "mine", first);
  fake.externalWrite("a.excalidraw", "theirs");
  network.up = true;
  assert.deepEqual(await storage.sync(), { saved: 0, conflicts: 1 });
  assert.equal(fake.textAt("a.excalidraw"), "theirs");
  assert.ok(fake.paths().some((p) => p !== "a.excalidraw" && fake.textAt(p) === "mine"));
  await assert.rejects(storage.write("a.excalidraw", "mine too", local), ConflictError);
});

test("offline, a stale version is refused, and a folder is not created", async () => {
  const { network, storage, shaOf } = setup();
  const first = await shaOf("a.excalidraw");
  network.up = false;
  await storage.write("a.excalidraw", "A2", first);
  await assert.rejects(storage.write("a.excalidraw", "stale", first), ConflictError);
  await assert.rejects(storage.write("d/.keep", "", undefined), /error\.offline/);
});

test("offline, the app creates a drawing and edits it", async () => {
  const { fake, network, storage, shaOf } = setup();
  await shaOf("a.excalidraw");
  const editor = createTextEditor("{}");
  const { engine } = createTestEngine({ storage, clock: createManualClock(), editor });
  const workspace = createWorkspace({ storage, engine, editor });
  network.up = false;
  await engine.exclusive(() => workspace.createDrawing("new.excalidraw"));
  assert.ok(workspace.drawingEntry("new.excalidraw"));
  network.up = true;
  await engine.exclusive(() => workspace.fetchListing());
  assert.ok(fake.paths().includes("new.excalidraw"));
});

test("every listed drawing can be opened offline, even never opened before", async () => {
  const { network, storage, shaOf } = setup();
  const sha = await shaOf("a.excalidraw");
  await storage.keepAll((await storage.list()).entries);
  network.up = false;
  assert.equal(await storage.read(sha), "A1");
});
