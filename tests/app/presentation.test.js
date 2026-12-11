import { test } from "node:test";
import assert from "node:assert/strict";
import { createPresentation } from "../../src/app/presentation.js";

function fakeEditor(count) {
  const log = [];
  return { log, slides: () => Array.from({ length: count }, (_, i) => ({ id: `f${i}` })), showSlide: (id) => log.push(id), setPresenting: (on) => log.push(on ? "on" : "off") };
}

test("a presentation walks the slides and stops at both ends", () => {
  const editor = fakeEditor(3);
  const show = createPresentation({ editor });
  assert.equal(show.active, false);
  assert.equal(show.start(), true);
  assert.deepEqual(show.position(), { number: 1, count: 3 });
  show.previous(); // nothing before the first
  show.next(); show.next(); show.next(); // nor after the last
  assert.deepEqual(show.position(), { number: 3, count: 3 });
  show.first();
  assert.equal(show.position().number, 1);
  show.last();
  assert.equal(show.position().number, 3);
  show.stop();
  assert.equal(show.active, false);
  assert.deepEqual([editor.log[0], editor.log.at(-1)], ["on", "off"]);
});

test("it starts from a chosen slide, and not at all without frames", () => {
  const editor = fakeEditor(4);
  const show = createPresentation({ editor });
  show.start(2);
  assert.equal(show.position().number, 3);
  show.stop();
  show.stop(); // a second stop changes nothing
  assert.equal(editor.log.filter((entry) => entry === "off").length, 1);
  assert.equal(createPresentation({ editor: fakeEditor(0) }).start(), false);
});
