import { test } from "node:test";
import assert from "node:assert/strict";
import { createNavigation } from "../../src/app/navigation.js";
import { createWorkspace } from "../../src/app/workspace.js";
import { createFakeStorage } from "../fakes/fake-storage.js";
import { createManualClock, createTextEditor, createTestEngine } from "./helpers.js";

// Navigation over the fake storage, with an editor that mounts text and a screen that records what it shows.
async function setup() {
  const { storage } = createFakeStorage({ "a.excalidraw": "A", "b.excalidraw": "B" });
  const editor = { ...createTextEditor("{}"), parse: async (json) => json, mount: () => {}, unmount: () => {} };
  const { engine } = createTestEngine({ storage, clock: createManualClock(), editor });
  const workspace = createWorkspace({ storage, engine, editor });
  await workspace.fetchListing();
  const shown = [];
  const record = (name) => (path) => shown.push(path ? `${name} ${path}` : name);
  const screen = Object.fromEntries(["showHome", "showPending", "showLeaving", "showOpening", "showOpenedDrawing", "showEditorAgain"].map((n) => [n, record(n)]));
  return { navigation: createNavigation({ storage, engine, workspace, editor, screen }), engine, shown };
}

// Holds the queue, as a save in progress does, until `release` is called.
async function busyQueue(engine) {
  let release;
  await new Promise((started) => engine.exclusive(() => new Promise((r) => {
    release = r;
    started();
  })));
  return release;
}

test("a click on a drawing shows it is opening at once, even while a save holds the queue", async () => {
  const { navigation, engine, shown } = await setup();
  const release = await busyQueue(engine);
  const opened = navigation.follow(() => "a.excalidraw");
  assert.deepEqual(shown, ["showPending a.excalidraw"], "before the queue is free");
  release();
  await opened;
  assert.deepEqual(shown.slice(-1), ["showOpenedDrawing a.excalidraw"]);
});

test("leaving a drawing shows home at once; the drawing already open is not opened again", async () => {
  const { navigation, engine, shown } = await setup();
  await navigation.follow(() => "a.excalidraw");
  shown.length = 0;
  await navigation.follow(() => "a.excalidraw");
  assert.deepEqual(shown, ["showEditorAgain", "showEditorAgain"], "shown at once, then confirmed by the queue; never reloaded");
  shown.length = 0;
  const release = await busyQueue(engine);
  const left = navigation.follow(() => "");
  assert.deepEqual(shown, ["showLeaving"]);
  release();
  await left;
  assert.deepEqual(shown, ["showLeaving", "showHome"]);
});

test("going back to a drawing still saving out of sight shows it again at once", async () => {
  const { navigation, engine, shown } = await setup();
  await navigation.follow(() => "a.excalidraw");
  shown.length = 0;
  const release = await busyQueue(engine);
  let address = "";
  const left = navigation.follow(() => address);
  address = "a.excalidraw"; // Forward before the save ended
  const back = navigation.follow(() => address);
  assert.deepEqual(shown, ["showLeaving", "showEditorAgain"], "both before the queue is free");
  release();
  await Promise.all([left, back]);
  assert.equal(engine.current?.path, "a.excalidraw", "the drawing was never closed");
});

test("a malformed address announces nothing, and the queued step reports it", async () => {
  const { navigation, shown } = await setup();
  await assert.rejects(navigation.follow(() => {
    throw new Error("Lien de dessin invalide");
  }), /invalide/);
  assert.deepEqual(shown, []);
});
