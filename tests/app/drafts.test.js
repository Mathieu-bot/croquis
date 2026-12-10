// F5 (docs/03-data-safety.md): a draft exists until the edit is stored, and what a closed tab left is saved.
import { test } from "node:test";
import assert from "node:assert/strict";
import { recoverDrafts } from "../../src/app/recover-drafts.js";
import { createFakeStorage } from "../fakes/fake-storage.js";
import { createFakeDrafts } from "../fakes/fake-drafts.js";
import { createManualClock, createTextEditor, createTestEngine } from "./helpers.js";

const PATH = "a.excalidraw";

async function openDrawing() {
  const fake = createFakeStorage({ [PATH]: "v0" });
  const clock = createManualClock();
  const editor = createTextEditor("v0");
  const drafts = createFakeDrafts();
  const t = createTestEngine({ storage: fake.storage, clock, editor, drafts });
  const { entries } = await fake.storage.list();
  const sha = entries[0].sha;
  t.engine.open({ path: PATH, sha, json: "v0" });
  t.engine.noteChange("loaded");
  const edit = () => t.engine.noteChange(editor.edit());
  return { fake, clock, editor, drafts, sha, edit, ...t };
}

test("a draft exists within 500 ms of a change, and is gone once the edit is stored", async () => {
  const s = await openDrawing();
  s.edit();
  s.clock.advance(500);
  assert.deepEqual(s.drafts.kept.get(PATH), { sha: s.sha, json: s.editor.scene });
  s.clock.advance(2000);
  await s.settle();
  assert.equal(s.drafts.kept.size, 0);
});

test("a failed save keeps the draft", async () => {
  const s = await openDrawing();
  s.fake.failNext("network");
  s.edit();
  s.clock.advance(2000);
  await s.settle();
  assert.equal(s.drafts.kept.get(PATH)?.json, s.editor.scene);
});

test("an edit made while a save is on its way keeps a draft based on the new version", async () => {
  const s = await openDrawing();
  s.fake.failNext(() => s.edit()); // drawn while the write is in flight
  s.edit();
  s.clock.advance(2000);
  await s.settle();
  const draft = s.drafts.kept.get(PATH);
  assert.equal(draft?.json, s.editor.scene);
  assert.notEqual(draft?.sha, s.sha);
});

test("a conflict copy leaves no draft of the original behind", async () => {
  const s = await openDrawing();
  s.fake.externalWrite(PATH, "other device");
  s.edit();
  s.clock.advance(2000);
  await s.settle();
  assert.equal(s.drafts.kept.size, 0);
});

// What a closed tab left, recovered on the next start.
async function recover(files, left, change = () => {}) {
  const fake = createFakeStorage(files);
  const { entries } = await fake.storage.list();
  const versionOf = (path) => entries.find((e) => e.path === path)?.sha;
  change(fake);
  const drafts = createFakeDrafts(left.map((d) => ({ ...d, sha: d.sha ?? versionOf(d.path) })));
  const result = await recoverDrafts({ drafts, storage: fake.storage });
  return { fake, drafts, result };
}

const copyOf = async (fake) => (await fake.storage.list()).entries.map((e) => e.path).find((p) => p.includes("conflit"));

test("a draft on an unchanged drawing is saved in place", async () => {
  const { fake, drafts, result } = await recover({ [PATH]: "v0" }, [{ path: PATH, json: "mine" }]);
  assert.equal(fake.textAt(PATH), "mine");
  assert.deepEqual(result, { saved: 1, conflicts: 0 });
  assert.deepEqual(await drafts.orphans(), []);
});

test("a draft of a drawing changed or deleted elsewhere becomes a conflict copy", async () => {
  const changed = await recover({ [PATH]: "v0" }, [{ path: PATH, json: "mine" }], (fake) => fake.externalWrite(PATH, "theirs"));
  assert.equal(changed.fake.textAt(PATH), "theirs");
  assert.equal(changed.fake.textAt(await copyOf(changed.fake)), "mine");
  const gone = await recover({}, [{ path: PATH, sha: "v9", json: "mine" }]);
  assert.equal(gone.fake.textAt(await copyOf(gone.fake)), "mine");
});

test("a draft already stored (the reply was lost) is dropped without a copy", async () => {
  const { fake, drafts, result } = await recover({ [PATH]: "v0" }, [{ path: PATH, json: "mine" }], (f) => f.externalWrite(PATH, "mine"));
  assert.deepEqual(result, { saved: 0, conflicts: 0 });
  assert.equal(await copyOf(fake), undefined);
  assert.deepEqual(await drafts.orphans(), []);
});

test("without a network the draft stays for later", async () => {
  const fake = createFakeStorage({ [PATH]: "v0" });
  const drafts = createFakeDrafts([{ path: PATH, sha: "v1", json: "mine" }]);
  fake.failNext("network");
  await assert.rejects(recoverDrafts({ drafts, storage: fake.storage }));
  assert.equal((await drafts.orphans()).length, 1);
});
