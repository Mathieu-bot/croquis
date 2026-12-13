// R5: every drawing has its versions, and restoring one adds a version.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createWorkspace } from "../../src/app/workspace.js";
import { createFakeStorage } from "../fakes/fake-storage.js";
import { createManualClock, createTextEditor, createTestEngine } from "./helpers.js";

async function setup(deps = {}) {
  const fake = createFakeStorage({ "a.excalidraw": "first" });
  const editor = createTextEditor("{}");
  const { engine } = createTestEngine({ storage: fake.storage, clock: createManualClock(), editor });
  const workspace = createWorkspace({ storage: fake.storage, engine, editor, ...deps });
  fake.externalWrite("a.excalidraw", "second");
  const run = (fn) => engine.exclusive(fn);
  return { fake, workspace, run };
}

const textsOf = async (fake, versions) => Promise.all(versions.map((v) => fake.storage.readAt(v)));

test("restoring an old version adds a new one, and keeps all the others", async () => {
  const { fake, workspace, run } = await setup();
  const [, oldest] = await run(() => workspace.versionsOf("a.excalidraw"));
  await run(() => workspace.restoreVersion("a.excalidraw", oldest));
  assert.equal(fake.textAt("a.excalidraw"), "first");
  assert.deepEqual(await textsOf(fake, await run(() => workspace.versionsOf("a.excalidraw"))), ["first", "second", "first"]);
});

test("a moved drawing keeps its history", async () => {
  const { fake, workspace, run } = await setup();
  await run(() => workspace.moveItem("a.excalidraw", "d/b.excalidraw"));
  assert.deepEqual((await textsOf(fake, await run(() => workspace.versionsOf("d/b.excalidraw")))).slice(-2), ["second", "first"]);
});

test("a restored version is announced, so that shared copies follow it", async () => {
  const announced = [];
  const { workspace, run } = await setup({ onRestored: (paths) => announced.push(...paths) });
  const [, oldest] = await run(() => workspace.versionsOf("a.excalidraw"));
  await run(() => workspace.restoreVersion("a.excalidraw", oldest));
  assert.deepEqual(announced, ["a.excalidraw"]);
});

test("drawings brought back from the trash are announced too", async () => {
  const announced = [];
  const { workspace, run } = await setup({ onRestored: (paths) => announced.push(...paths) });
  await run(() => workspace.fetchListing());
  await run(() => workspace.deleteItem("a.excalidraw"));
  const [deleted] = await run(() => workspace.deletedItems());
  await run(() => workspace.restoreDeleted(deleted));
  assert.deepEqual(announced, ["a.excalidraw"]);
});
