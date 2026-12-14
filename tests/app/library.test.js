// R6: the same library on every device, and no shape lost to another device's write.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createLibrary, createVisitorLibrary, LIBRARY_PATH } from "../../src/app/library.js";
import { createFakeStorage } from "../fakes/fake-storage.js";
import { createManualClock, createTextEditor, createTestEngine } from "./helpers.js";

const shape = (id) => ({ id, elements: [{}] });

function device(fake) {
  const { engine, settle } = createTestEngine({ storage: fake.storage, clock: createManualClock(), editor: createTextEditor("{}") });
  const errors = [];
  return { library: createLibrary({ storage: fake.storage, engine, onError: (e) => errors.push(e) }), settle, errors };
}

const idsOf = (items) => items.map((i) => i.id).sort();

test("a saved library is loaded back on another device", async () => {
  const fake = createFakeStorage();
  const first = device(fake);
  assert.deepEqual(await first.library.load(), []);
  first.library.changed([shape("a")]);
  await first.settle();
  assert.deepEqual(idsOf(await device(fake).library.load()), ["a"]);
});

test("loading, or reporting what is stored, writes nothing", async () => {
  const fake = createFakeStorage();
  const d = device(fake);
  const items = await d.library.load();
  d.library.changed(items);
  await d.settle();
  assert.equal(fake.textAt(LIBRARY_PATH), undefined);
});

test("two devices adding shapes keep both", async () => {
  const fake = createFakeStorage();
  const [one, two] = [device(fake), device(fake)];
  await one.library.load();
  await two.library.load();
  one.library.changed([shape("a")]);
  await one.settle();
  two.library.changed([shape("b")]);
  await two.settle();
  assert.deepEqual(idsOf(await device(fake).library.load()), ["a", "b"]);
  assert.deepEqual(two.errors, []);
});

test("a shape removed here stays removed when another device wrote meanwhile", async () => {
  const fake = createFakeStorage();
  const one = device(fake);
  one.library.changed([shape("a"), shape("b")]);
  await one.settle();
  const two = device(fake);
  await two.library.load();
  one.library.changed([shape("a"), shape("b"), shape("c")]);
  await one.settle();
  two.library.changed([shape("a")]); // removes b, without having seen c
  await two.settle();
  assert.deepEqual(idsOf(await device(fake).library.load()), ["a", "c"]);
});

test("adding a downloaded library keeps what was there", async () => {
  const fake = createFakeStorage();
  const d = device(fake);
  d.library.changed([shape("a")]);
  await d.settle();
  assert.deepEqual(idsOf(await d.library.add([shape("a"), shape("b")])), ["a", "b"]);
  await d.settle();
  assert.deepEqual(idsOf(await device(fake).library.load()), ["a", "b"]);
});

test("a shape added elsewhere survives the changes that follow here", async () => {
  const fake = createFakeStorage();
  const [one, two] = [device(fake), device(fake)];
  one.library.changed([shape("a")]);
  await one.settle();
  await two.library.load();
  one.library.changed([shape("a"), shape("b")]);
  await one.settle();
  two.library.changed([shape("a"), shape("c")]); // this editor never saw b
  await two.settle();
  two.library.changed([shape("a"), shape("c"), shape("d")]);
  await two.settle();
  assert.deepEqual(idsOf(await device(fake).library.load()), ["a", "b", "c", "d"]);
  assert.deepEqual(idsOf(await two.library.load()), ["a", "b", "c", "d"]); // and the next drawing opens with it
});

test("a shape removed before it was written stays removed", async () => {
  const fake = createFakeStorage();
  const d = device(fake);
  d.library.changed([shape("a")]);
  await d.settle();
  d.library.changed([shape("a"), shape("x")]);
  d.library.changed([shape("a")]);
  await d.settle();
  assert.deepEqual(idsOf(await device(fake).library.load()), ["a"]);
});

test("a shape removed stays removed while earlier changes still wait to be written", async () => {
  const fake = createFakeStorage();
  const d = device(fake);
  d.library.changed([shape("a"), shape("x")]);
  await d.settle();
  d.library.changed([shape("a")]);
  d.library.changed([shape("a"), shape("x"), shape("y")]); // put back for a moment
  d.library.changed([shape("a"), shape("y")]);
  await d.settle();
  assert.deepEqual(idsOf(await device(fake).library.load()), ["a", "y"]);
});

test("a visitor's library is theirs, and only when signed in with a known repository", async () => {
  const fake = createFakeStorage({ [LIBRARY_PATH]: JSON.stringify({ libraryItems: [shape("a")] }) });
  assert.equal(createVisitorLibrary({ signedIn: false, remembered: "me/skizz-drawings", storage: fake.storage }), undefined);
  assert.equal(createVisitorLibrary({ signedIn: true, remembered: null, storage: fake.storage }), undefined);
  assert.equal(createVisitorLibrary({ signedIn: true, remembered: "me/skizz-drawings", storage: undefined }), undefined);
  const library = createVisitorLibrary({ signedIn: true, remembered: "me/skizz-drawings", storage: fake.storage });
  assert.deepEqual(idsOf(await library.load()), ["a"]);
  library.changed([shape("a"), shape("b")]); // a shape added while visiting
  for (let i = 0; i < 10; i++) await new Promise(setImmediate);
  assert.match(fake.textAt(LIBRARY_PATH), /"id":"b"/);
});
