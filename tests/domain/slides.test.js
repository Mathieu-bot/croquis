import { test } from "node:test";
import assert from "node:assert/strict";
import { slidesOf } from "../../src/domain/slides.js";

const frame = (id, x, y, extra = {}) => ({ id, type: "frame", x, y, width: 400, height: 300, name: null, versionNonce: 1, isDeleted: false, ...extra });

test("frames are slides, read by rows then left to right, deleted ones left out", () => {
  const elements = [frame("d", 0, 700), frame("b", 500, 10), frame("a", 0, 0), frame("c", 0, 350), frame("gone", 9, 9, { isDeleted: true }), { id: "box", type: "rectangle", x: 0, y: 0 }];
  assert.deepEqual(slidesOf(elements).map((s) => [s.id, s.number]), [["a", 1], ["b", 2], ["c", 3], ["d", 4]]);
});

test("a name is kept as typed, or left for the screen to number", () => {
  const [named, plain] = slidesOf([frame("a", 0, 0, { name: "  Intro " }), frame("b", 500, 0, { name: "   " })]);
  assert.deepEqual([named.name, plain.name], ["Intro", null]);
});

test("a slide's version follows what is inside it, and nothing else", () => {
  const inside = { id: "r", type: "rectangle", frameId: "a", versionNonce: 5, isDeleted: false };
  const before = slidesOf([frame("a", 0, 0), frame("b", 500, 0), inside]).map((s) => s.version);
  const after = slidesOf([frame("a", 0, 0), frame("b", 500, 0), { ...inside, versionNonce: 9 }]).map((s) => s.version);
  assert.notEqual(before[0], after[0]);
  assert.equal(before[1], after[1]);
});

test("no frame, no slide", () => assert.deepEqual(slidesOf([{ id: "r", type: "rectangle", x: 0, y: 0 }]), []));

test("speaker notes come from the frame, and a change of them is a change of the slide", () => {
  const plain = slidesOf([frame("a", 0, 0)])[0];
  const noted = slidesOf([frame("a", 0, 0, { customData: { notes: "Say hello" }, versionNonce: 2 })])[0];
  assert.equal(plain.notes, "");
  assert.equal(noted.notes, "Say hello");
  assert.notEqual(plain.version, noted.version);
});
