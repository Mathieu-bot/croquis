import { test } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import { ConflictError } from "../../src/ports/storage.js";
import { createWorkspace } from "../../src/app/workspace.js";
import { movePaths } from "../../src/domain/paths.js";
import { createFakeStorage } from "../fakes/fake-storage.js";
import { createManualClock, createTextEditor, createTestEngine } from "./helpers.js";

// A workspace on the home screen (no open drawing). `storage` lets a test wrap the fake's operations.
async function home(files, wrap = (storage) => storage) {
  const fake = createFakeStorage(files);
  const storage = wrap(fake.storage, fake);
  const editor = createTextEditor("{}");
  const { engine } = createTestEngine({ storage, clock: createManualClock(), editor });
  const workspace = createWorkspace({ storage, engine, editor });
  await workspace.fetchListing();
  const run = (fn) => engine.exclusive(fn);
  return { fake, workspace, run };
}

test("creating a drawing or folder that already exists fails and changes nothing", async () => {
  const { fake, workspace, run } = await home({ "a.excalidraw": "x", "d/.keep": "" });
  await assert.rejects(run(() => workspace.createDrawing("a.excalidraw")), /error\.exists/);
  await assert.rejects(run(() => workspace.createFolder("d")), /error\.exists/);
  assert.deepEqual(fake.paths(), ["a.excalidraw", "d/.keep"]);
});

test("an incomplete listing refuses move and delete", async () => {
  const incomplete = (storage) => ({ ...storage, list: async () => ({ ...(await storage.list()), complete: false }) });
  const { fake, workspace, run } = await home({ "d/a.excalidraw": "a" }, incomplete);
  await assert.rejects(run(() => workspace.moveItem("d", "e")), /error\.tooBig/);
  await assert.rejects(run(() => workspace.deleteItem("d")), /error\.tooBig/);
  assert.deepEqual(fake.paths(), ["d/a.excalidraw"]);
});

test("moving a folder follows it in the selected folder", async () => {
  const { workspace, run } = await home({ "d/s/a.excalidraw": "a" });
  workspace.selectFolder("d/s");
  await run(() => workspace.moveItem("d", "e"));
  assert.equal(workspace.selectedFolder, "e/s");
});

test("moving the folder of the open drawing saves its edit first, then follows it", async () => {
  const fake = createFakeStorage({ "d/a.excalidraw": "v0" });
  const editor = createTextEditor("v0");
  const { engine } = createTestEngine({ storage: fake.storage, clock: createManualClock(), editor });
  const workspace = createWorkspace({ storage: fake.storage, engine, editor });
  await workspace.fetchListing();
  engine.open({ path: "d/a.excalidraw", sha: workspace.drawingEntry("d/a.excalidraw").sha, json: "v0" });
  engine.noteChange("loaded");
  engine.noteChange(editor.edit()); // unsaved when the move starts
  await engine.exclusive(() => workspace.moveItem("d", "e"));
  assert.equal(engine.current.path, "e/a.excalidraw");
  assert.equal(fake.textAt("e/a.excalidraw"), editor.scene);
  assert.deepEqual(fake.paths(), ["e/a.excalidraw"]);
});

// ---------- property: F4 of docs/03-data-safety.md ----------

const segment = fc.constantFrom("a", "b", "c");
const filePath = fc.tuple(fc.array(segment, { maxLength: 2 }), fc.constantFrom("x.excalidraw", "y.excalidraw", ".keep"))
  .map(([folders, name]) => [...folders, name].join("/"));
const scenario = fc.record({
  files: fc.uniqueArray(filePath, { minLength: 1, maxLength: 8 }),
  op: fc.constantFrom("move", "delete"),
  from: fc.array(segment, { minLength: 1, maxLength: 2 }).map((s) => s.join("/")),
  to: fc.array(segment, { minLength: 1, maxLength: 2 }).map((s) => `${s.join("/")}z`),
  concurrent: fc.boolean(),
});

test("property: a move or delete applies entirely, or not at all when another commit landed first", async () => {
  await fc.assert(fc.asyncProperty(scenario, async ({ files, op, from, to, concurrent }) => {
    const initial = Object.fromEntries(files.map((p) => [p, `text of ${p}`]));
    // The other device commits just after the operation read its listing, before its change reaches storage.
    let armed = false;
    const racing = (storage, fake) => ({
      ...storage,
      list: async () => {
        const listing = await storage.list();
        if (armed) fake.externalWrite("other.excalidraw", "other device");
        armed = false;
        return listing;
      },
    });
    const { fake, workspace, run } = await home(initial, racing);
    armed = concurrent;
    const before = Object.fromEntries(fake.paths().map((p) => [p, fake.textAt(p)]));
    let expected;
    try {
      expected = op === "move" ? movePaths((await fake.storage.list()).entries, from, to) : null;
    } catch {
      return; // movePaths refuses this move (target exists or inside source): not what F4 is about
    }
    const touched = files.some((p) => p === from || p.startsWith(`${from}/`));
    const result = run(() => (op === "move" ? workspace.moveItem(from, to) : workspace.deleteItem(from)));
    if (concurrent && touched) {
      await assert.rejects(result, ConflictError);
      const after = Object.fromEntries(fake.paths().filter((p) => p !== "other.excalidraw").map((p) => [p, fake.textAt(p)]));
      assert.deepEqual(after, before, "nothing changed");
      return;
    }
    await result;
    const paths = fake.paths().filter((p) => p !== "other.excalidraw");
    const gone = op === "move" ? expected.map((c) => c.from) : files.filter((p) => p === from || p.startsWith(`${from}/`));
    for (const p of gone) assert.ok(!paths.includes(p), `${p} still there`);
    if (op === "move") for (const c of expected) assert.equal(fake.textAt(c.to), before[c.from], `${c.to} moved`);
    for (const p of files.filter((q) => !gone.includes(q))) assert.equal(fake.textAt(p), before[p], `${p} untouched`);
    assert.ok(fake.maxActive <= 1, "two storage operations ran at once");
  }), { numRuns: 300 });
});

test("dates kept from an earlier visit are not asked again, and only listed files keep theirs", async () => {
  const fake = createFakeStorage({ "a.excalidraw": "x", "b.excalidraw": "y" });
  const asked = [];
  const storage = { ...fake.storage, lastModified: async (paths) => (asked.push(...paths), new Map(paths.map((p) => [p, new Date("2026-12-01")]))) };
  const editor = createTextEditor("{}");
  const { engine } = createTestEngine({ storage, clock: createManualClock(), editor });
  let kept = [];
  const first = createWorkspace({ storage, engine, editor, saveDates: (dates) => (kept = dates) });
  await first.fetchListing();
  assert.deepEqual(asked.sort(), ["a.excalidraw", "b.excalidraw"]);
  assert.equal(kept.length, 2);

  asked.length = 0;
  const again = createWorkspace({ storage, engine, editor, savedDates: [...kept, ["gone.excalidraw\nsha", "2020-01-01T00:00:00.000Z"]], saveDates: (dates) => (kept = dates) });
  await again.fetchListing();
  assert.deepEqual(asked, [], "a returning visit asks GitHub for no date");
  assert.equal(again.visibleDrawings().length, 2);
  assert.ok(again.visibleDrawings().every((d) => d.modified?.toISOString() === "2026-12-01T00:00:00.000Z"));
  assert.ok(kept.every(([key]) => !key.startsWith("gone.excalidraw")), "dates of files no longer listed are dropped");
});

test("a listing kept from an earlier visit only shows: operations list again before acting", async () => {
  const fake = createFakeStorage({ "a.excalidraw": "x" });
  const editor = createTextEditor("{}");
  const { engine } = createTestEngine({ storage: fake.storage, clock: createManualClock(), editor });
  let kept = null;
  const first = createWorkspace({ storage: fake.storage, engine, editor, saveListing: (listing) => (kept = listing) });
  await first.fetchListing();
  assert.deepEqual(kept.entries.map((e) => e.path), ["a.excalidraw"]);

  await fake.externalWrite("b.excalidraw", "from another device");
  const again = createWorkspace({ storage: fake.storage, engine, editor });
  again.restoreListing(kept);
  assert.deepEqual(again.visibleDrawings().map((d) => d.path), ["a.excalidraw"], "shown at once, before any request");
  await assert.rejects(engine.exclusive(() => again.createDrawing("b.excalidraw")), /error\.exists/, "the stale listing did not hide b");
  await engine.exclusive(() => again.moveItem("a.excalidraw", "c.excalidraw"));
  assert.deepEqual(fake.paths(), ["b.excalidraw", "c.excalidraw"], "the move built on the fresh listing kept b");
});

test("duplicating copies the stored content under a new name, and refuses a name in use", async () => {
  const { fake, workspace, run } = await home({ "a.excalidraw": "content", "b.excalidraw": "other" });
  await run(() => workspace.duplicateDrawing("a.excalidraw", "a (copy).excalidraw"));
  assert.deepEqual(fake.paths(), ["a (copy).excalidraw", "a.excalidraw", "b.excalidraw"]);
  assert.equal(fake.textAt("a (copy).excalidraw"), "content");
  await assert.rejects(run(() => workspace.duplicateDrawing("a.excalidraw", "b.excalidraw")), /error\.existsInFolder/);
});

test("importing stores a valid drawing file under a free name and refuses anything else", async () => {
  const scene = JSON.stringify({ type: "excalidraw", version: 2, elements: [], appState: {} });
  const { fake, workspace, run } = await home({ "plan.excalidraw": "x" });
  assert.equal(await run(() => workspace.importDrawing("plan.excalidraw", scene)), "plan (2).excalidraw");
  assert.equal(await run(() => workspace.importDrawing("notes.json", scene, "d")), "d/notes.excalidraw");
  assert.equal(fake.textAt("d/notes.excalidraw"), scene);
  await assert.rejects(run(() => workspace.importDrawing("x.json", "{\"a\":1}")), /error\.importInvalid/);
  await assert.rejects(run(() => workspace.importDrawing("x.json", "not json")), /error\.importInvalid/);
  assert.deepEqual(fake.paths(), ["d/notes.excalidraw", "plan (2).excalidraw", "plan.excalidraw"]);
});
