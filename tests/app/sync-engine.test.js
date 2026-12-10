import { test } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import { AuthError } from "../../src/ports/storage.js";
import { createFakeStorage } from "../fakes/fake-storage.js";
import { createManualClock, createTextEditor, createTestEngine } from "./helpers.js";

const PATH = "cours/plan.excalidraw";

// Opens PATH as the drawing being edited, as navigation would after reading it from storage.
async function openDrawing() {
  const fake = createFakeStorage({ [PATH]: "v0" });
  const clock = createManualClock();
  const editor = createTextEditor("v0");
  const t = createTestEngine({ storage: fake.storage, clock, editor });
  const { entries } = await fake.storage.list();
  t.engine.open({ path: PATH, sha: entries.find((e) => e.path === PATH).sha, json: "v0" });
  t.engine.noteChange("loaded"); // the editor's first change callback is the scene loading
  return { fake, clock, editor, ...t };
}

const edit = (s) => s.engine.noteChange(s.editor.edit());

test("an edit is saved about 2 seconds after the last change", async () => {
  const s = await openDrawing();
  edit(s);
  assert.equal(s.lastStatus(), "dirty");
  s.clock.advance(1900);
  assert.equal(s.fake.textAt(PATH), "v0");
  s.clock.advance(100);
  await s.settle();
  assert.equal(s.fake.textAt(PATH), s.editor.scene);
  assert.equal(s.lastStatus(), "saved");
});

test("the first change callback (the scene loading) is not an edit", async () => {
  const s = await openDrawing();
  s.clock.advance(60000);
  await s.settle();
  assert.deepEqual(s.fake.calls, ["list"]);
});

test("a failed save says so, and is retried 10 seconds later", async () => {
  const s = await openDrawing();
  s.fake.failNext("network");
  edit(s);
  s.clock.advance(2000);
  await s.settle();
  assert.equal(s.lastStatus(), "error");
  assert.equal(s.fake.textAt(PATH), "v0");
  s.clock.advance(10000);
  await s.settle();
  assert.equal(s.fake.textAt(PATH), s.editor.scene);
  assert.equal(s.lastStatus(), "saved");
});

test("a drawing changed elsewhere is kept, and the edit goes to a conflict copy", async () => {
  const s = await openDrawing();
  s.fake.externalWrite(PATH, "from another device");
  edit(s);
  s.clock.advance(2000);
  await s.settle();
  assert.equal(s.fake.textAt(PATH), "from another device");
  assert.match(s.engine.current.path, /^cours\/plan \(conflit 2026-12-10 09h00m02s\)\.excalidraw$/);
  assert.equal(s.fake.textAt(s.engine.current.path), s.editor.scene);
  assert.equal(s.statuses.at(-1).message, "Modifié ailleurs : ta version est dans la copie « conflit ».");
});

test("a refused session is reported, the edit stays unsaved, and the next flush saves it", async () => {
  const s = await openDrawing();
  s.fake.failNext("auth");
  edit(s);
  s.clock.advance(2000);
  await s.settle();
  assert.ok(s.errors[0] instanceof AuthError);
  assert.ok(s.engine.current.dirty);
  await s.engine.flush(); // what signing in again does
  assert.equal(s.fake.textAt(PATH), s.editor.scene);
});

test("an operation after a failed save is refused, so leaving cannot drop the edit", async () => {
  const s = await openDrawing();
  s.fake.failNext("network");
  edit(s);
  await assert.rejects(s.engine.exclusive(() => s.engine.saveBeforeOperation()), /n'a pas pu être enregistré/);
  assert.ok(s.engine.current.dirty);
});

test("a save that fails while the next one is already scheduled leaves a single retry", async () => {
  const s = await openDrawing();
  s.fake.failNext(() => {
    edit(s); // schedules the next save...
    throw new Error("Pas de connexion à GitHub : vérifie ton réseau."); // ...then this one fails
  });
  edit(s);
  s.clock.advance(2000);
  await s.settle();
  assert.equal(s.clock.pending(), 1, "two retries would show the login form twice after an expired token");
});

// ---------- properties: F1, F2 and F3 of docs/03-data-safety.md ----------

const action = fc.oneof(
  fc.constant({ type: "edit" }),
  fc.boolean().map((hideTab) => ({ type: "editWhileSaving", hideTab })), // an edit made while a write is on its way
  fc.constantFrom(500, 2000, 10000).map((ms) => ({ type: "wait", ms })),
  fc.constantFrom("network", "auth").map((kind) => ({ type: "fail", kind })),
  fc.constant({ type: "external" }), // another device writes the drawing open here, whatever its path now
  fc.constant({ type: "timePassesDuringSave" }), // timers fire while a storage call runs
  fc.constant({ type: "leave" }), // back to home, or any operation that saves first
);

test("property: edits are never lost, never claimed saved too early, never overwrite another device, never overlap", async () => {
  await fc.assert(fc.asyncProperty(fc.array(action, { maxLength: 25 }), async (actions) => {
    const s = await openDrawing();
    const lastExternal = new Map(); // path -> last version another device wrote there
    let sessionRefused = false;
    const check = () => {
      // "saved" means this exact drawing reached storage; another device may replace it later (it stays in history).
      if (s.lastStatus() === "saved") assert.ok(s.fake.everStored(s.editor.scene), "status says saved");
      assert.ok(s.fake.maxActive <= 1, "two storage operations ran at once");
    };
    for (const a of actions) {
      if (a.type === "edit") edit(s);
      if (a.type === "editWhileSaving") {
        // Runs inside the next storage call, after the drawing was read for it and before it lands;
        // hiding the tab then asks for a second save at once.
        s.fake.failNext(() => {
          edit(s);
          if (a.hideTab) s.engine.flush();
        });
        edit(s);
        s.clock.advance(2000);
      }
      if (a.type === "wait") s.clock.advance(a.ms);
      if (a.type === "fail") s.fake.failNext(a.kind);
      if (a.type === "external") {
        const text = `external ${s.fake.calls.length}`;
        s.fake.externalWrite(s.engine.current.path, text);
        lastExternal.set(s.engine.current.path, text);
      }
      if (a.type === "timePassesDuringSave") s.fake.failNext(() => s.clock.advance(10000));
      if (a.type === "leave") {
        try {
          await s.engine.exclusive(() => s.engine.saveBeforeOperation());
          assert.ok(s.fake.everStored(s.editor.scene), "left with an unsaved edit");
        } catch {
          assert.ok(s.engine.current.dirty, "a refused leave must keep the edit unsaved");
        }
      }
      await s.settle();
      sessionRefused ||= s.errors.some((e) => e instanceof AuthError);
      check();
    }
    // The network comes back: queued failures play out, the user signs in again if asked, timers run.
    for (let round = 0; round < 20 && s.engine.hasUnsavedEdit; round++) {
      sessionRefused ||= s.errors.some((e) => e instanceof AuthError);
      if (sessionRefused) await s.engine.flush();
      s.clock.advance(10000);
      await s.settle();
      check();
    }
    assert.ok(s.fake.everStored(s.editor.scene), "the last edit is stored");
    for (const [path, text] of lastExternal) assert.equal(s.fake.textAt(path), text, `another device's version of ${path} was overwritten`);
  }), { numRuns: 300 });
});
