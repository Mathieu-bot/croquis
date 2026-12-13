// The MCP server and the app must agree on what a drawing's slides are: the same frames, the same numbers.
import { test } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import { slidesOf as served } from "../../mcp/scene.mjs";
import { slidesOf } from "../../src/domain/slides.js";

const frame = fc.record({ column: fc.nat(3), row: fc.nat(3), jitter: fc.integer({ min: -100, max: 100 }) });

test("a slide has the same number for the assistant as in the app", () => {
  fc.assert(fc.property(fc.uniqueArray(frame, { maxLength: 8, selector: (f) => `${f.column},${f.row}` }), (frames) => {
    const elements = frames.map((f, i) => ({ id: `f${i}`, type: "frame", x: f.column * 1040, y: f.row * 700 + f.jitter, width: 960, height: 540 }));
    assert.deepEqual(served(elements).map((e) => e.id), slidesOf(elements).map((s) => s.id));
  }), { numRuns: 300 });
});
