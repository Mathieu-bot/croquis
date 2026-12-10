// R5: what is deleted can be restored, with its content, without overwriting anything.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createWorkspace } from "../../src/app/workspace.js";
import { createFakeStorage } from "../fakes/fake-storage.js";
import { createManualClock, createTextEditor, createTestEngine } from "./helpers.js";

async function setup() {
  const fake = createFakeStorage({ "d/a.excalidraw": "A", "d/e/b.excalidraw": "B", "keep.excalidraw": "K" });
  const editor = createTextEditor("{}");
  const { engine } = createTestEngine({ storage: fake.storage, clock: createManualClock(), editor });
  const workspace = createWorkspace({ storage: fake.storage, engine, editor });
  const run = (fn) => engine.exclusive(fn);
  return { fake, workspace, run };
}

test("a deleted folder comes back with every drawing, and leaves the list", async () => {
  const { fake, workspace, run } = await setup();
  await run(() => workspace.deleteItem("d"));
  const [deletion] = await run(() => workspace.deletedItems());
  assert.equal(deletion.path, "d");
  await run(() => workspace.restoreDeleted(deletion));
  assert.equal(fake.textAt("d/a.excalidraw"), "A");
  assert.equal(fake.textAt("d/e/b.excalidraw"), "B");
  assert.deepEqual(await run(() => workspace.deletedItems()), []);
});

test("restoring never overwrites a drawing that took the name", async () => {
  const { fake, workspace, run } = await setup();
  await run(() => workspace.deleteItem("d/a.excalidraw"));
  const [deletion] = await run(() => workspace.deletedItems());
  fake.externalWrite("d/a.excalidraw", "new one");
  await assert.rejects(run(() => workspace.restoreDeleted(deletion)), /error\.exists/);
  assert.equal(fake.textAt("d/a.excalidraw"), "new one");
});
