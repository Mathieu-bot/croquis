import { test } from "node:test";
import assert from "node:assert/strict";
import { BEACON, startWebAnalytics } from "../../src/adapters/web-analytics.js";

function page() {
  const added = [];
  return { added, document: { createElement: () => ({ setAttribute(name, value) { this[name] = value; } }), head: { append: (node) => added.push(node) } } };
}

test("the counter is added to the page, with the site's token", () => {
  const { added, document } = page();
  assert.equal(startWebAnalytics({ doNotTrack: false, document }), true);
  assert.equal(added.length, 1);
  assert.equal(added[0].src, BEACON.src);
  assert.deepEqual(JSON.parse(added[0]["data-cf-beacon"]), { token: BEACON.token });
});

test("nothing is loaded for a browser that asks not to be tracked", () => {
  const { added, document } = page();
  assert.equal(startWebAnalytics({ doNotTrack: true, document }), false);
  assert.equal(added.length, 0);
});
