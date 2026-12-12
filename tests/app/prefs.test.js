// Pinned drawings follow the person across devices, and two devices pinning at once keep both.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createPrefs, PREFS_PATH } from "../../src/app/prefs.js";
import { createFakeStorage } from "../fakes/fake-storage.js";
import { createManualClock, createTextEditor, createTestEngine } from "./helpers.js";

function device(fake) {
  const { engine, settle } = createTestEngine({ storage: fake.storage, clock: createManualClock(), editor: createTextEditor("{}") });
  const errors = [];
  return { prefs: createPrefs({ storage: fake.storage, engine, onError: (e) => errors.push(e) }), settle, errors };
}

test("a pin is stored and found again on another device", async () => {
  const fake = createFakeStorage();
  const one = device(fake);
  await one.prefs.load();
  await one.prefs.setPinned("a.excalidraw", true);
  assert.equal(one.prefs.isPinned("a.excalidraw"), true);
  const other = device(fake);
  await other.prefs.load();
  assert.equal(other.prefs.isPinned("a.excalidraw"), true);
  await other.prefs.setPinned("a.excalidraw", false);
  assert.equal(other.prefs.isPinned("a.excalidraw"), false);
  assert.deepEqual(JSON.parse(fake.textAt(PREFS_PATH)).pins, []);
});

test("loading writes nothing, and two devices pinning at once keep both pins", async () => {
  const fake = createFakeStorage();
  const [one, two] = [device(fake), device(fake)];
  await one.prefs.load();
  await two.prefs.load();
  assert.equal(fake.textAt(PREFS_PATH), undefined);
  await one.prefs.setPinned("a.excalidraw", true);
  await two.prefs.setPinned("b.excalidraw", true); // its stored version is stale: merged
  assert.deepEqual(JSON.parse(fake.textAt(PREFS_PATH)).pins.sort(), ["a.excalidraw", "b.excalidraw"]);
  assert.equal(two.errors.length + one.errors.length, 0);
});

test("the sort order is kept, and an unknown one is ignored", async () => {
  const fake = createFakeStorage();
  const one = device(fake);
  await one.prefs.load();
  assert.equal(one.prefs.sort(), "recent");
  await one.prefs.setSort("name");
  await one.prefs.setSort("nonsense");
  const other = device(fake);
  await other.prefs.load();
  assert.equal(other.prefs.sort(), "name");
});
