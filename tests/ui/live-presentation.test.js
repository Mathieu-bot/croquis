import { test } from "node:test";
import assert from "node:assert/strict";
import { installFakeDom } from "../fakes/fake-dom.js";
import { initLanguage } from "../../src/ui/i18n.js";
installFakeDom();
const { createLivePresentationControls } = await import("../../src/ui/live-presentation.js");
initLanguage({ getItem: () => null }, ["en"]);

function setup() {
  const { $ } = installFakeDom();
  const sent = [], followed = [];
  let slide = { id: "a" };
  const editor = { slideBox: () => ({ x: 10, y: 20, width: 200, height: 100 }) };
  const listen = document.addEventListener;
  document.addEventListener = (type, run, capture) => {
    if (type === "keydown") assert.equal(capture, true);
    listen(type, run, capture);
  };
  const controls = createLivePresentationControls({ editor, current: () => slide, sendLaser: (...xy) => sent.push(xy), onFollow: (on) => followed.push(on) });
  return { $, controls, sent, followed, editor, stop: () => { slide = null; controls.stop(); } };
}

test("L toggles the laser only during a presentation, not while typing or with modifiers", () => {
  const { $, controls, sent, stop } = setup();
  for (const target of [{ tagName: "INPUT" }, { tagName: "TEXTAREA" }, { tagName: "SELECT" }, { isContentEditable: true }]) {
    document.fire("keydown", { key: "l", target });
    assert.equal(controls.active, false);
  }
  for (const flag of ["ctrlKey", "metaKey", "altKey", "repeat"]) {
    document.fire("keydown", { key: "l", [flag]: true });
    assert.equal(controls.active, false);
  }
  document.fire("keydown", { key: "k" });
  assert.equal(controls.active, false);
  document.fire("keydown", { key: "L" });
  assert.equal(controls.active, true);
  assert.equal($("presentLaser").getAttribute("aria-pressed"), "true");
  $("presenter").fire("pointermove", { clientX: 110, clientY: 45 });
  assert.deepEqual(sent, [[0.5, 0.25]]);
  assert.equal($("liveLaser").hidden, false);
  assert.equal($("liveLaser").style.left, "110px");
  assert.equal($("liveLaser").style.top, "45px");
  $("presenter").fire("pointermove", { clientX: 0, clientY: 0 });
  assert.equal(sent.length, 1);
  assert.equal($("liveLaser").hidden, true);
  window.fire("blur");
  assert.equal(controls.active, false);
  assert.equal($("presentLaser").getAttribute("aria-pressed"), "false");
  $("presentLaser").click();
  assert.equal(controls.active, true);
  stop();
  document.fire("keydown", { key: "l" });
  assert.equal(controls.active, false);
});

test("the laser accepts each frame edge, rejects each outside edge and empty boxes, and never sends while off", () => {
  const { $, controls, sent, editor } = setup();
  const move = (clientX, clientY) => $("presenter").fire("pointermove", { clientX, clientY });
  move(110, 70);
  assert.equal(sent.length, 0);
  $("presentLaser").click();
  for (const [x, y] of [[0, 0.5], [1, 0.5], [0.5, 0], [0.5, 1]]) {
    move(10 + x * 200, 20 + y * 100);
    assert.deepEqual(sent.at(-1), [x, y]);
  }
  for (const [x, y] of [[-0.1, 0.5], [1.1, 0.5], [0.5, -0.1], [0.5, 1.1]]) {
    move(10 + x * 200, 20 + y * 100);
    assert.equal(sent.length, 4);
    assert.equal($("liveLaser").hidden, true);
  }
  for (const box of [null, { x: 0, y: 0, width: 0, height: 100 }, { x: 0, y: 0, width: 200, height: 0 }, { x: 0, y: 0, width: -1, height: 100 }, { x: 0, y: 0, width: 200, height: -1 }]) {
    editor.slideBox = () => box;
    move(0, 0);
    assert.equal(sent.length, 4);
  }
  controls.stop();
});

test("follow control reflects the mode, toggles it, and maps the remote laser through the frame", () => {
  const { $, controls, followed, editor } = setup();
  $("liveFollow").click(); // it starts following: the first click frees the view
  assert.deepEqual(followed, [false]);
  followed.length = 0;
  controls.setState({ available: true, following: true });
  assert.equal($("liveFollow").hidden, false);
  assert.equal($("liveFollow").textContent, "Follow / Free");
  assert.equal($("liveFollow").getAttribute("aria-pressed"), "true");
  $("liveFollow").click();
  assert.deepEqual(followed, [false]);
  controls.setState({ available: true, following: false });
  $("liveFollow").click();
  assert.deepEqual(followed, [false, true]);
  controls.setLaser({ id: "b", x: 1, y: 0 });
  assert.equal($("liveLaser").style.left, "210px");
  assert.equal($("liveLaser").style.top, "20px");
  editor.slideBox = () => null;
  controls.setLaser({ id: "gone", x: 0, y: 0 });
  assert.equal($("liveLaser").hidden, true);
  controls.setState({ available: false, following: true });
  assert.equal($("liveFollow").hidden, true);
  controls.stop();
});

test("the local laser expires after one second and a new movement replaces its timer", (t) => {
  const timers = new Map();
  let next = 0;
  t.mock.method(globalThis, "setTimeout", (run, ms) => { assert.equal(ms, 1000); timers.set(++next, run); return next; });
  t.mock.method(globalThis, "clearTimeout", (id) => timers.delete(id));
  const { $, controls } = setup();
  $("presentLaser").click();
  $("presenter").fire("pointermove", { clientX: 110, clientY: 70 });
  $("presenter").fire("pointermove", { clientX: 120, clientY: 80 });
  assert.equal(timers.size, 1);
  assert.equal($("liveLaser").hidden, false);
  [...timers.values()][0]();
  assert.equal($("liveLaser").hidden, true);
  controls.stop();
});
