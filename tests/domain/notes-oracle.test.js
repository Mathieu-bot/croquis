// What must hold of the assistant's reading whatever the drawing: oracles that need no expected text.
import { test } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import { notesOf } from "../../src/domain/notes.js";

// Cells of a grid, each holding a loose text, a boxed text, a framed text, or a frame-sized background.
const cell = fc.record({ kind: fc.constantFrom("loose", "boxed", "framed", "backed"), column: fc.nat(3), row: fc.nat(5), size: fc.constantFrom(16, 20, 40), picked: fc.boolean() });
const drawingOf = (cells) => {
  const elements = [];
  const words = [];
  const taken = new Set();
  cells.forEach(({ kind, column, row, size }, i) => {
    if (taken.has(`${column},${row}`)) return;
    taken.add(`${column},${row}`);
    const x = column * 500;
    const y = row * 300 + column; // never the same height twice, so that reading order has no tie
    const word = `w${i}.`;
    words.push({ word, id: `t${i}`, i });
    const text = { id: `t${i}`, type: "text", text: word, fontSize: size, x: x + 20, y: y + 20, width: 100, height: 30 };
    if (kind === "boxed") elements.push({ id: `b${i}`, type: "rectangle", x, y, width: 200, height: 100 }, { ...text, containerId: `b${i}` });
    else if (kind === "framed") elements.push({ id: `f${i}`, type: "frame", name: `F${i}`, x, y, width: 300, height: 200 }, { ...text, frameId: `f${i}` });
    else if (kind === "backed") elements.push({ id: `f${i}`, type: "frame", name: `F${i}`, x, y, width: 300, height: 200 }, { id: `b${i}`, type: "rectangle", x: x - 5, y: y - 5, width: 310, height: 210, frameId: `f${i}` }, { ...text, frameId: `f${i}` });
    else elements.push(text);
  });
  return { elements, words };
};
const cells = fc.array(cell, { maxLength: 9 });
const occurrences = (text, word) => text.split(word).length - 1;

test("every text of the drawing is told once, however it is boxed or framed", () => {
  fc.assert(fc.property(cells, (given) => {
    const { elements, words } = drawingOf(given);
    const { text } = notesOf(elements);
    for (const { word } of words) assert.equal(occurrences(text, word), 1, word);
  }), { numRuns: 300 });
});

test("the order of the elements in the file, and where the drawing stands, change nothing", () => {
  fc.assert(fc.property(cells, fc.integer({ min: -9999, max: 9999 }), fc.integer({ min: -9999, max: 9999 }), fc.integer(), (given, dx, dy, seed) => {
    const { elements } = drawingOf(given);
    const shuffled = elements.map((e, i) => [Math.imul(i + 1, seed | 1) >>> 0, e]).sort((a, b) => a[0] - b[0]).map(([, e]) => ({ ...e, x: e.x + dx, y: e.y + dy }));
    assert.equal(notesOf(shuffled).text, notesOf(elements).text);
  }), { numRuns: 300 });
});

test("a selection reads the selected texts and no other", () => {
  fc.assert(fc.property(cells, (given) => {
    const { elements, words } = drawingOf(given);
    const picked = words.filter(({ i }) => given[i].picked);
    if (!picked.length) return;
    const { text } = notesOf(elements, Object.fromEntries(picked.map(({ id }) => [id, true])));
    for (const { word, i } of words) assert.equal(occurrences(text, word), given[i].picked ? 1 : 0, word);
  }), { numRuns: 300 });
});
