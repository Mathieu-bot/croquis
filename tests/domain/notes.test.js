// The assistant reads the reader's own words: not what it drew itself, and only the selection when there is one.
import { test } from "node:test";
import assert from "node:assert/strict";
import { notesOf } from "../../src/domain/notes.js";

const text = (id, words, y, more = {}) => ({ id, type: "text", text: words, x: 0, y, ...more });
const drawing = [
  text("b", "second", 20), text("a", "first", 10),
  { id: "box", type: "rectangle", x: 0, y: 30 }, text("in", "in a box", 31, { containerId: "box" }),
  text("ai", "invented", 0, { customData: { ai: true } }),
];

test("everything the reader wrote, in reading order, without what the assistant drew", () => {
  assert.deepEqual(notesOf(drawing), { text: "first\nsecond\nin a box", count: 3, selected: false });
});

test("a selection narrows it, a shape bringing the text it holds", () => {
  assert.deepEqual(notesOf(drawing, { box: true }), { text: "in a box", count: 1, selected: true });
});

test("a selection of the assistant's own drawing is ignored, unless nothing else is written", () => {
  assert.equal(notesOf(drawing, { ai: true }).text, "first\nsecond\nin a box"); // just inserted, still selected
  assert.equal(notesOf(drawing.slice(4), { ai: true }).text, "invented");
  assert.deepEqual(notesOf([]), { text: "", count: 0, selected: false });
});
