import { test } from "node:test";
import assert from "node:assert/strict";
import { reconcile, mergeDrawings } from "../../src/domain/merge.js";
import { drawing, el, ids } from "./drawings.js";

test("live changes: the higher version wins, ties by nonce, and order follows the index", () => {
  const local = [el("a", 2, { index: "a1" }), el("b", 1, { index: "a2", versionNonce: 5 })];
  const remote = [el("a", 1, { index: "a1" }), el("b", 1, { index: "a2", versionNonce: 3 }), el("c", 1, { index: "a0" })];
  const merged = reconcile(local, remote);
  assert.deepEqual(ids(merged), ["c", "a", "b"]);
  assert.equal(merged[1].version, 2);
  assert.equal(merged[2].versionNonce, 3);
});

test("live changes never take away what is being drawn here", () => {
  assert.equal(reconcile([el("a", 1)], [el("a", 9)], new Set(["a"]))[0].version, 1);
});

test("two saves merge: both additions and edits are kept, deletions stay deleted", () => {
  const base = drawing(el("gone"), el("edited"), el("kept"));
  const mine = drawing(el("edited"), el("kept"), el("mine")); // deleted "gone", added "mine"
  const theirs = drawing(el("gone"), el("edited", 2), el("kept"), el("theirs"));
  const merged = JSON.parse(mergeDrawings(base, mine, theirs)).elements;
  assert.deepEqual(ids(merged).sort(), ["edited", "kept", "mine", "theirs"]);
  assert.equal(merged.find((e) => e.id === "edited").version, 2);
});

test("an element deleted on one side but changed on the other survives", () => {
  const merged = mergeDrawings(drawing(el("a")), drawing(), drawing(el("a", 2)));
  assert.deepEqual(ids(JSON.parse(merged).elements), ["a"]);
});

test("a merge equal to one side returns that very text, and a non-drawing cannot be merged", () => {
  const base = drawing(el("a"));
  const theirs = drawing(el("a"), el("b"));
  assert.equal(mergeDrawings(base, base, theirs), theirs);
  assert.equal(mergeDrawings(base, theirs, base), theirs);
  assert.equal(mergeDrawings(base, "nope", theirs), null);
});
