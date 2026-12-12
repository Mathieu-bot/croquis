// Moving a slide trades two numbers and nothing else; moving it back restores every position.
import { test } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import { moveSlide, slidesOf } from "../../src/domain/slides.js";

const frame = fc.record({ column: fc.nat(3), row: fc.nat(3), jitter: fc.integer({ min: -100, max: 100 }) });
const where = (elements) => elements.map((e) => [e.id, e.x, e.y]);

test("moving a slide swaps it with its neighbour, its content following, and back again", () => {
  fc.assert(fc.property(fc.uniqueArray(frame, { minLength: 2, maxLength: 8, selector: (f) => `${f.column},${f.row}` }), fc.nat(), fc.constantFrom(-1, 1), (frames, pick, by) => {
    const elements = frames.flatMap((f, i) => {
      const x = f.column * 1040;
      const y = f.row * 700 + f.jitter;
      return [
        { id: `f${i}`, type: "frame", x, y, width: 960, height: 540 },
        { id: `in${i}`, type: "text", frameId: `f${i}`, x: x + 40, y: y + 40, width: 100, height: 30 },
        { id: `on${i}`, type: "rectangle", x: x + 300, y: y + 300, width: 50, height: 50 }, // drawn on it, belonging to no frame
      ];
    });
    const order = slidesOf(elements).map((s) => s.id);
    const from = pick % order.length;
    const to = from + by;
    if (to < 0 || to >= order.length) return;
    const moved = moveSlide(elements, order[from], by);
    const expected = [...order];
    [expected[from], expected[to]] = [expected[to], expected[from]];
    assert.deepEqual(slidesOf(moved).map((s) => s.id), expected);
    for (const e of moved) if (e.type !== "frame") {
      const host = moved.find((f) => f.id === `f${e.id.slice(2)}`);
      assert.deepEqual([e.x - host.x, e.y - host.y], e.type === "text" ? [40, 40] : [300, 300], e.id);
    }
    assert.deepEqual(where(moveSlide(moved, order[from], -by)), where(elements));
  }), { numRuns: 300 });
});
