import { test } from "node:test";
import assert from "node:assert/strict";
import { createLivePresentation } from "../../src/app/live-presentation.js";

function setup() {
  const shown = [], lasers = [], states = [], timers = new Map(), options = [];
  let next = 0;
  const editor = { slides: () => [{ id: "a" }, { id: "b" }], showSlide: (id, settings) => { shown.push(id); options.push(settings); } };
  const show = createLivePresentation({ editor, onLaser: (point) => lasers.push(point), onState: (state) => states.push(state), later: (run, ms) => {
    assert.equal(ms, 1000);
    timers.set(++next, run);
    return next;
  }, cancel: (id) => timers.delete(id) });
  return { show, shown, lasers, states, timers, editor, options };
}

test("a follower shows existing frames; free mode stays still and resuming follows the latest slide", () => {
  const { show, shown, states, lasers } = setup();
  show.receive({ type: "laser", x: 0, y: 0 });
  assert.equal(lasers.filter(Boolean).length, 0);
  show.receive({ type: "slide", n: 0 });
  assert.deepEqual(shown, ["a"]);
  assert.deepEqual(states.at(-1), { available: true, following: true });
  show.follow(false);
  show.receive({ type: "slide", n: 1 });
  show.receive({ type: "laser", x: 0.5, y: 0.6 });
  assert.deepEqual(shown, ["a"]);
  assert.equal(lasers.filter(Boolean).length, 0);
  show.follow(true);
  assert.deepEqual(shown, ["a", "b"]);
  show.receive({ type: "slide", n: 5 });
  assert.deepEqual(shown, ["a", "b"]);
});

test("a removed frame is not shown or pointed at, unknown kinds are ignored, and following does not animate", () => {
  const { show, shown, lasers, editor, options } = setup();
  show.receive({ type: "slide", n: 1 });
  assert.deepEqual(options, [{ animate: false }]);
  show.receive({ type: "future", x: 0, y: 0 });
  assert.equal(lasers.filter(Boolean).length, 0);
  editor.slides = () => [{ id: "a" }];
  show.follow(true);
  show.receive({ type: "laser", x: 0, y: 0 });
  assert.deepEqual(shown, ["b"]);
  assert.equal(lasers.filter(Boolean).length, 0);
});

test("a slide received before the scene is retried when the frames arrive, without moving a free spectator", () => {
  const { show, shown, editor, states } = setup();
  editor.slides = () => [];
  show.receive({ type: "slide", n: 1 });
  assert.deepEqual(shown, []);
  editor.slides = () => [{ id: "a" }];
  show.receive({ type: "refresh" });
  assert.deepEqual(shown, []);
  editor.slides = () => [{ id: "a" }, { id: "b" }];
  show.receive({ type: "refresh" });
  assert.deepEqual(shown, ["b"]);
  assert.deepEqual(states.at(-1), { available: true, following: true });
  show.receive({ type: "refresh" });
  assert.deepEqual(shown, ["b"]);
  show.follow(false);
  show.receive({ type: "slide", n: 2 });
  editor.slides = () => [{ id: "a" }, { id: "b" }, { id: "c" }];
  show.receive({ type: "refresh" });
  assert.deepEqual(shown, ["b"]);
  show.follow(true);
  assert.deepEqual(shown, ["b", "c"]);
  show.receive({ type: "slide", n: 3 });
  show.receive({ type: "reset" });
  editor.slides = () => [{ id: "a" }, { id: "b" }, { id: "c" }, { id: "d" }];
  show.receive({ type: "refresh" });
  assert.deepEqual(shown, ["b", "c"]);
});

test("scene batches can insert earlier frames: the follower ends on the requested slide in the complete order", () => {
  const { show, editor, shown } = setup();
  editor.slides = () => [];
  show.receive({ type: "slide", n: 1 });
  editor.slides = () => [{ id: "b" }, { id: "c" }];
  show.receive({ type: "refresh" });
  assert.deepEqual(shown, ["c"]);
  editor.slides = () => [{ id: "a" }, { id: "b" }, { id: "c" }];
  show.receive({ type: "refresh" });
  assert.deepEqual(shown, ["c", "b"]);
  show.receive({ type: "refresh" });
  assert.deepEqual(shown, ["c", "b"]);
});

test("a laser never points at the previous slide while its new frame has not arrived", () => {
  const { show, lasers, shown } = setup();
  show.receive({ type: "slide", n: 0 });
  show.receive({ type: "laser", x: 0, y: 0 });
  show.receive({ type: "slide", n: 2 });
  assert.equal(lasers.at(-1), null);
  const before = lasers.filter(Boolean).length;
  show.receive({ type: "laser", x: 0, y: 0 });
  assert.equal(lasers.filter(Boolean).length, before);
  show.follow(true);
  assert.deepEqual(shown, ["a"]);
});

test("a laser is on the followed frame, expires after one second, and is cleared on a slide or reset", () => {
  const { show, lasers, states, timers, editor } = setup();
  show.receive({ type: "slide", n: 1 });
  show.receive({ type: "laser", x: 0, y: 1 });
  assert.deepEqual(lasers.at(-1), { id: "b", x: 0, y: 1 });
  show.receive({ type: "laser", x: 1, y: 0 });
  assert.equal(timers.size, 1);
  [...timers.values()][0]();
  assert.equal(lasers.at(-1), null);
  show.receive({ type: "laser", x: 0, y: 0 });
  show.receive({ type: "slide", n: 0 });
  assert.equal(lasers.at(-1), null);
  assert.equal(timers.size, 0);
  show.receive({ type: "laser", x: 0, y: 0 });
  show.follow(false);
  assert.equal(lasers.at(-1), null);
  show.receive({ type: "reset" });
  assert.deepEqual(states.at(-1), { available: false, following: true });
  assert.equal(timers.size, 0);
  show.follow(true);
  editor.slides = () => [];
  show.receive({ type: "slide", n: 0 });
  assert.equal(states.at(-1).available, false);
});
