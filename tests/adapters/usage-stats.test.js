// The usage report: what it carries, when it stays home.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createUsageStats } from "../../src/adapters/usage-stats.js";

function setup({ status = 204, doNotTrack = false } = {}) {
  const kept = new Map();
  const sent = [];
  const clock = { at: 0 };
  const server = { status };
  const deps = {
    store: { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v), removeItem: (k) => kept.delete(k) },
    fetchFn: async (url, options) => {
      if (server.status === 0) throw new Error("offline");
      sent.push(JSON.parse(options.body));
      return { ok: server.status < 300 };
    },
    getTicket: async () => null,
    now: () => clock.at,
    env: { doNotTrack, online: () => true, coarse: true, shortSide: 390, installed: false, lang: () => "fr" },
  };
  return { kept, sent, clock, server, open: () => createUsageStats(deps) };
}

test("a visit reports the one before it: minutes on screen and what it used, and nothing else", async () => {
  const { sent, clock, open } = setup();
  const first = open();
  await first.send();
  first.note("comment");
  first.note("comment");
  first.note("/etc/passwd");
  clock.at = 7 * 60_000;
  first.pause();
  clock.at = 60 * 60_000; // out of sight: not counted
  await open().send();
  assert.deepEqual(sent, [
    { v: 1, first: true, lang: "fr", device: "mobile", installed: false, prev: [] },
    { v: 1, first: false, lang: "fr", device: "mobile", installed: false, prev: [{ minutes: 7, features: ["comment"] }] },
  ]);
});

test("a failed report waits for a later visit, silently", async () => {
  const { sent, clock, server, open } = setup({ status: 0 });
  const first = open();
  await first.send();
  clock.at = 120_000;
  first.pause();
  server.status = 503;
  await open().send();
  server.status = 204;
  await open().send();
  assert.deepEqual(sent.at(-1).prev, [{ minutes: 2, features: [] }]);
  await open().send();
  assert.deepEqual(sent.at(-1).prev, []);
});

test("Do Not Track or opting out sends nothing and keeps nothing", async () => {
  const tracked = setup({ doNotTrack: true });
  const quiet = tracked.open();
  quiet.note("comment");
  await quiet.send();
  assert.deepEqual([tracked.sent.length, tracked.kept.size], [0, 0]);

  const chosen = setup();
  const stats = chosen.open();
  stats.note("comment");
  stats.setEnabled(false);
  await stats.send();
  stats.pause();
  assert.deepEqual([chosen.sent.length, [...chosen.kept.keys()]], [0, ["skizz-stats"]]);
});
