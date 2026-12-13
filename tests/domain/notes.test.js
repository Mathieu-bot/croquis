// The assistant reads the reader's own words: not what it drew itself, and only the selection when there is one.
import { test } from "node:test";
import assert from "node:assert/strict";
import { byAssistant, notesOf } from "../../src/domain/notes.js";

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

test("a selection is all that is read, whoever wrote it, even when it holds no text", () => {
  assert.deepEqual(notesOf(drawing, { ai: true }), { text: "invented", count: 1, selected: true });
  assert.deepEqual(notesOf([...drawing, { id: "dot", type: "ellipse", x: 0, y: 40 }], { dot: true }), { text: "", count: 0, selected: true });
});

test("without a selection, a drawing made by the assistant alone is still read", () => {
  assert.equal(notesOf(drawing.slice(4)).text, "invented");
  assert.deepEqual(notesOf([]), { text: "", count: 0, selected: false });
});

const at = (id, type, x, y, width = 100, height = 40, more = {}) => ({ id, type, x, y, width, height, ...more });
const word = (id, words, x, y, more = {}) => at(id, "text", x, y, 100, 30, { text: words, fontSize: 20, ...more });
const boxed = (id, words, x, y) => [at(id, "rectangle", x, y, 160, 60), word(`${id}-t`, words, x + 30, y + 15, { containerId: id })];
const arrow = (id, from, to, more = {}) => at(id, "arrow", from[0], from[1], 0, 0, { points: [[0, 0], [to[0] - from[0], to[1] - from[1]]], ...more });

test("arrows are told as links, bound or merely drawn near, with their label and direction", () => {
  const parts = [...boxed("a", "Cause", 0, 0), ...boxed("b", "Effect", 0, 300), ...boxed("c", "Aside", 600, 300)];
  const bound = arrow("x", [80, 60], [80, 300], { startBinding: { elementId: "a" }, endBinding: { elementId: "b" }, endArrowhead: "arrow" });
  const label = word("x-t", "leads to", 90, 180, { containerId: "x" });
  const drawn = arrow("y", [164, 330], [596, 330], { endArrowhead: null }); // touches nothing, no head
  const back = arrow("z", [160, 20], [640, 296], { startArrowhead: "arrow", endArrowhead: null });
  const { text, count } = notesOf([...parts, bound, label, drawn, back]);
  assert.equal(count, 4); // the arrow's label is sent too
  assert.equal(text, "Cause\nEffect\nAside\nLinks:\n- Cause -> Effect (leads to)\n- Effect — Aside\n- Aside -> Cause");
});

test("columns are read one after the other, under the title that spans them", () => {
  const drawing = [word("t", "Title", 0, 0, { width: 800, fontSize: 40 })];
  for (const [i, [words, x, y]] of [["right 1", 500, 100], ["left 1", 0, 105], ["right 2", 500, 140], ["left 2", 0, 145]].entries()) drawing.push(word(`w${i}`, words, x, y));
  assert.equal(notesOf(drawing).text, "# Title\nleft 1\nleft 2\nright 1\nright 2");
});

test("what a box or a frame holds is indented under it", () => {
  const drawing = [
    at("f", "frame", 0, 0, 900, 600, { name: "Lesson", customData: { notes: "say this" } }),
    at("around", "rectangle", 10, 10, 400, 300), word("p", "one", 20, 20, { frameId: "f" }), word("q", "two\nlines", 20, 100, { frameId: "f" }),
    ...boxed("big", "Heading", 500, 10).map((e) => ({ ...e, frameId: "f", ...(e.type === "rectangle" && { width: 300, height: 300 }) })),
    word("r", "inside", 520, 150, { frameId: "f" }),
  ];
  assert.equal(notesOf(drawing).text, "[Lesson]\n  (notes) say this\n  (box)\n    one\n    two\n    lines\n  Heading\n    inside");
});

test("only the selected things are linked and listed", () => {
  const parts = [...boxed("a", "Cause", 0, 0), ...boxed("b", "Effect", 0, 300), ...boxed("c", "Aside", 600, 300)];
  const links = [arrow("x", [80, 60], [80, 300]), arrow("y", [160, 330], [600, 330])];
  assert.equal(notesOf([...parts, ...links], { a: true, b: true }).text, "Cause\nEffect\nLinks:\n- Cause -> Effect");
});

test("a big emoji is a picture, not a heading", () => {
  assert.equal(notesOf([word("a", "🧠", 0, 0, { fontSize: 60 }), word("b", "Idea", 0, 100), word("c", "Other", 0, 200)]).text, "🧠\nIdea\nOther");
});

const shape = (id, type, x, y, width, height, more = {}) => ({ id, type, x, y, width, height, ...more });

test("a background wider than its frame does not swallow what the frame holds", () => {
  const read = notesOf([
    shape("f", "frame", 0, 0, 400, 300, { name: "Cell" }), shape("bg", "rectangle", -10, -10, 420, 320, { frameId: "f" }),
    text("a", "Mitochondria", 20, { frameId: "f" }), text("b", "Nucleus", 100, { frameId: "f" }), text("o", "outside", 0, { x: 600 }),
  ]);
  assert.equal(read.text, "[Cell]\n  Mitochondria\n  Nucleus\noutside");
});

test("a diagram the assistant drew is read with its arrows", () => {
  const read = notesOf([
    shape("s", "rectangle", 0, 0, 100, 40), text("st", "Start", 5, { x: 10, containerId: "s" }),
    shape("e", "rectangle", 0, 200, 100, 40), text("et", "End", 205, { x: 10, containerId: "e" }),
    shape("ar", "arrow", 50, 40, 0, 160, { points: [[0, 0], [0, 160]], startBinding: { elementId: "s" }, endBinding: { elementId: "e" } }),
  ].map(byAssistant));
  assert.equal(read.text, "Start\nEnd\nLinks:\n- Start -> End");
});

test("the label of an arrow that joins nothing is still read", () => {
  const arrow = shape("ar", "arrow", 0, 0, 100, 0, { points: [[0, 0], [100, 0]] });
  assert.deepEqual(notesOf([arrow, text("l", "yes", 0, { containerId: "ar" })], { ar: true }), { text: "yes", count: 1, selected: true });
});

test("a sheet text the reader rewrote is theirs again", () => {
  const sheet = byAssistant(text("s", "as drawn", 10));
  const kept = byAssistant(text("k", "left as drawn", 20));
  const rewritten = { ...sheet, text: "corrected", originalText: "corrected" };
  assert.equal(notesOf([rewritten, kept, text("m", "my note", 30)]).text, "corrected\nmy note");
  assert.equal(notesOf([rewritten, kept]).text, "corrected\nleft as drawn"); // nothing of their own: all of it
  const frame = byAssistant(shape("f", "frame", 0, 0, 400, 300, { name: "Sheet", customData: { notes: "say" } }));
  assert.match(notesOf([{ ...frame, customData: { ...frame.customData, notes: "say this" } }, text("m", "my note", 900)]).text, /say this/);
});

test("a frame's name and speaker notes are counted separately, including nested frames", () => {
  const outer = shape("outer", "frame", 0, 0, 500, 500, { name: "Outer", customData: { notes: "say" } });
  const inner = shape("inner", "frame", 20, 20, 200, 200, { name: "Inner", frameId: "outer" });
  assert.deepEqual(notesOf([outer, inner]), { text: "[Outer]\n  (notes) say\n  [Inner]", count: 3, selected: false });
});

test("missing font sizes do not change the usual size, and a wider vertical gap sets reading order", () => {
  assert.equal(notesOf([word("a", "Title", 0, 0, { fontSize: 40 }), word("b", "Body", 0, 100), word("c", "Legacy", 0, 200, { fontSize: undefined })]).text, "# Title\nBody\nLegacy");
  assert.equal(notesOf([word("right", "First", 120, 0), word("left", "Second", 0, 100)]).text, "First\nSecond");
});

test("a plain line between two boxes is not described as an arrow", () => {
  const parts = [...boxed("a", "Start", 0, 0), ...boxed("b", "End", 0, 300)];
  const line = { ...arrow("line", [80, 60], [80, 300]), type: "line" };
  assert.equal(notesOf([...parts, line]).text, "Start\nEnd");
});
