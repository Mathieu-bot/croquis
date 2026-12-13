import { test } from "node:test";
import assert from "node:assert/strict";
import { installFakeDom } from "../fakes/fake-dom.js";
import { createPresentation } from "../../src/app/presentation.js";
installFakeDom();
const { createPresentationPanel } = await import("../../src/ui/presentation.js");

test("the panel publishes the slide on start and navigation, stops the laser and does not advance on a laser click", (t) => {
  const { $ } = installFakeDom();
  t.mock.method(globalThis, "setInterval", () => 0);
  t.mock.method(globalThis, "setTimeout", () => 0);
  $("presenter").classList.add = () => {};
  const editor = { slides: () => [{ id: "a" }, { id: "b" }], showSlide() {}, setPresenting() {}, closeSidebar() {} };
  const presentation = createPresentation({ editor });
  const sent = [];
  let laser = true;
  let stopped = 0;
  const panel = createPresentationPanel({ editor, presentation, onSlide: (n) => sent.push(n), laser: () => laser, onStop: () => stopped++ });
  panel.start();
  assert.deepEqual(sent, [0]);
  $("presentCatcher").fire("pointerup", { clientX: 1000 });
  assert.deepEqual(sent, [0]);
  laser = false;
  $("presentNext").click();
  assert.deepEqual(sent, [0, 1]);
  panel.stop();
  assert.equal(stopped, 1);
  assert.equal(presentation.active, false);
});
