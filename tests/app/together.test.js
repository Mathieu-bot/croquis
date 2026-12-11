// Several people on one drawing (R10): saves merge instead of making copies.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createSyncEngine } from "../../src/app/sync-engine.js";
import { mirror } from "../../src/app/mirror.js";
import { createSpaceStorage } from "../../src/app/space-storage.js";
import { shareView } from "../../src/app/sharing.js";
import { mergeDrawings } from "../../src/domain/merge.js";
import { createCipher } from "../../src/adapters/crypto.js";
import { createFakeStorage } from "../fakes/fake-storage.js";
import { createManualClock } from "./helpers.js";
import { createSpaceServer } from "./space-server.js";
import { drawing, el, ids } from "../domain/drawings.js";

const PATH = "plan.excalidraw";
const idsIn = (text) => ids(JSON.parse(text).elements).sort();

function person(fake, { shared = true } = {}) {
  let scene = fake.textAt(PATH);
  let edits = 0;
  const editor = { mounted: true, serialize: () => scene, applyDrawing: (json) => (scene = json) };
  const clock = createManualClock();
  const engine = createSyncEngine({
    storage: fake.storage, clock, editor,
    onStatus: () => {}, onSaved: () => {}, onRetarget: () => {}, onError: (err) => assert.fail(err),
    latest: async () => {
      if (!shared) return null;
      const sha = (await fake.storage.list()).entries.find((e) => e.path === PATH).sha;
      return { sha, json: await fake.storage.read(sha) };
    },
  });
  return {
    engine, editor,
    async open() {
      const sha = (await fake.storage.list()).entries.find((e) => e.path === PATH).sha;
      engine.open({ path: PATH, sha, json: scene });
      engine.noteChange("loaded");
    },
    draw(id) {
      scene = drawing(...JSON.parse(scene).elements, el(id));
      engine.noteChange(`edit ${++edits}`);
    },
    save: () => engine.flush(),
  };
}

test("two people saving the same drawing both end up in it, with no copy", async () => {
  const fake = createFakeStorage({ [PATH]: drawing(el("a")) });
  const [one, two] = [person(fake), person(fake)];
  await one.open();
  await two.open();
  one.draw("b");
  two.draw("c");
  await one.save();
  await two.save();
  assert.deepEqual(fake.paths(), [PATH]);
  assert.deepEqual(idsIn(fake.textAt(PATH)), ["a", "b", "c"]);
  assert.deepEqual(idsIn(two.editor.serialize()), ["a", "b", "c"], "the second sees the first's element");
});

test("a drawing that is not edited together still gets a conflict copy", async () => {
  const fake = createFakeStorage({ [PATH]: drawing(el("a")) });
  const one = person(fake, { shared: false });
  await one.open();
  fake.externalWrite(PATH, drawing(el("z")));
  one.draw("b");
  await one.save();
  assert.equal(fake.paths().length, 2);
});

test("what someone else stored is shown without losing the edit not saved yet", async () => {
  const fake = createFakeStorage({ [PATH]: drawing(el("a")) });
  const one = person(fake);
  await one.open();
  one.draw("mine");
  fake.externalWrite(PATH, drawing(el("a"), el("theirs")));
  const sha = (await fake.storage.list()).entries[0].sha;
  one.engine.absorb({ sha, json: fake.textAt(PATH) });
  await one.save();
  assert.deepEqual(idsIn(fake.textAt(PATH)), ["a", "mine", "theirs"]);
});

test("the owner's file and an edit link changed apart become one drawing", async () => {
  const fake = createFakeStorage({ [PATH]: drawing(el("a")) });
  const server = createSpaceServer();
  const cipher = createCipher();
  const spaces = server.client({ id: 1, login: "owner" });
  const key = cipher.newKey();
  const writeToken = await cipher.tokenFor(key, "write");
  const id = await spaces.create({ kind: "share", mode: "edit", comments: "off", writeToken });
  const space = createSpaceStorage({ spaces, cipher, space: { id, key, writeToken } });
  const base = {};
  const run = () => mirror({ space, storage: fake.storage, view: shareView(PATH), base, merge: mergeDrawings });
  await run();

  const [doc] = (await space.list()).entries;
  await space.write(PATH, drawing(el("a"), el("guest")), doc.sha);
  fake.externalWrite(PATH, drawing(el("a"), el("owner")));
  const result = await run();

  assert.equal(result.conflicts, 0);
  assert.deepEqual(fake.paths(), [PATH]);
  assert.deepEqual(idsIn(fake.textAt(PATH)), ["a", "guest", "owner"]);
  assert.deepEqual(idsIn(await space.read((await space.list()).entries[0].sha)), ["a", "guest", "owner"]);
});

test("another person's own settings never cause a save", async () => {
  const fake = createFakeStorage({ [PATH]: drawing(el("a")) });
  const one = person(fake);
  await one.open();
  const withGrid = JSON.parse(drawing(el("a")));
  withGrid.appState.gridModeEnabled = true;
  one.editor.applyDrawing(JSON.stringify(withGrid));
  const writes = () => fake.calls.filter((c) => c === "write").length;
  one.engine.noteChange("settings");
  await one.save();
  assert.equal(writes(), 0);
});
