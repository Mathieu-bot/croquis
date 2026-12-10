import { test } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import { relativeTime as relative, groupByRecency } from "../../src/domain/time.js";

// Intl puts non-breaking spaces between numbers and units; the tests compare plain ones.
const relativeTime = (...args) => relative(...args).replace(/\s/g, " ");

test("relativeTime", () => {
  const now = new Date(2026, 11, 9, 15, 0);
  assert.equal(relativeTime(new Date(2026, 11, 9, 14, 59, 40), now), "maintenant");
  assert.equal(relativeTime(new Date(2026, 11, 9, 14, 35), now), "il y a 25 min");
  assert.equal(relativeTime(new Date(2026, 11, 9, 12, 0), now), "il y a 3 h");
  assert.equal(relativeTime(new Date(2026, 11, 8, 20, 0), now), "hier");
  assert.equal(relativeTime(new Date(2026, 11, 5, 9, 0), now), "il y a 4 j");
  assert.equal(relativeTime(new Date(2026, 10, 28), now), "28 nov.");
  assert.equal(relativeTime(new Date(2025, 10, 28), now), "28 nov. 2025");
  assert.equal(relativeTime(null, now), "");
  assert.equal(relativeTime(new Date(2026, 11, 8, 20, 0), now, "en"), "yesterday");
  assert.equal(relativeTime(new Date(2026, 10, 28), now, "en"), "Nov 28");
});

test("groupByRecency keeps order and drops empty groups", () => {
  const now = new Date(2026, 11, 9, 15, 0);
  const d = (name, date) => ({ name, modified: date });
  const groups = groupByRecency([d("a", new Date(2026, 11, 9, 8)), d("b", new Date(2026, 11, 1)), d("c", null)], now);
  assert.deepEqual(groups.map((g) => [g.key, g.drawings.map((x) => x.name)]), [
    ["today", ["a"]],
    ["earlier", ["b", "c"]],
  ]);
  assert.deepEqual(groupByRecency([d("x", new Date(2026, 11, 7))], now).map((g) => g.key), ["week"]);
});

test("property: recency groups partition a newest-first list, in order, with no empty group", () => {
  const now = new Date(2026, 11, 9, 15, 0);
  const dates = fc.array(fc.option(fc.integer({ min: 0, max: 40 * 24 }), { nil: null }), { maxLength: 20 })
    .map((hours) => hours
      .map((h, i) => ({ name: `d${i}`, modified: h === null ? null : new Date(now - h * 3600000) }))
      .sort((a, b) => (b.modified ?? 0) - (a.modified ?? 0)));
  fc.assert(fc.property(dates, (drawings) => {
    const groups = groupByRecency(drawings, now);
    assert.deepEqual(groups.flatMap((g) => g.drawings), drawings);
    for (const g of groups) assert.ok(g.drawings.length > 0);
    assert.equal(new Set(groups.map((g) => g.key)).size, groups.length, "each key appears once");
  }));
});
