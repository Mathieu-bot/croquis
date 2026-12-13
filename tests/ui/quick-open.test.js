// Quick open: typing filters the drawings, the arrows and Enter pick one.
import { test } from "node:test";
import assert from "node:assert/strict";
import { installFakeDom } from "../fakes/fake-dom.js";
import { initLanguage } from "../../src/ui/i18n.js";

installFakeDom();
const { createQuickOpen } = await import("../../src/ui/quick-open.js");
initLanguage({ getItem: () => null }, ["en"]);

function setup(search) {
  const { $ } = installFakeDom();
  globalThis.location = { hash: "" };
  const drawings = [{ path: "a/roof.excalidraw", name: "roof", folder: "a" }, { path: "wall.excalidraw", name: "wall", folder: "" }];
  const done = [];
  const quick = createQuickOpen({ drawings: () => drawings, search, actions: () => [{ label: () => "New drawing", run: () => done.push("new") }] });
  return { $, quick, done };
}
const names = ($) => $("quickList").querySelectorAll("span").map((s) => s.textContent);

test("opening lists the drawings and the actions, typing narrows them", () => {
  const { $, quick } = setup();
  quick.open();
  assert.deepEqual(names($), ["roof", "wall", "New drawing"]);
  $("quickInput").value = "wal";
  $("quickInput").fire("input");
  assert.deepEqual(names($), ["wall"]);
  $("quickInput").value = "zzz";
  $("quickInput").fire("input");
  assert.equal($("quickList").querySelectorAll(".none").length, 1);
});

test("content search keeps ranked first eight and ignores late answers including after reopen", async () => {
  const pending = [];
  const { $, quick } = setup((drawings, query) => new Promise((resolve) => pending.push({ query, resolve })));
  quick.open();
  $("quickInput").value = "first";
  $("quickInput").fire("input");
  $("quickInput").value = "second";
  $("quickInput").fire("input");
  pending[1].resolve(Array.from({ length: 10 }, (_, n) => ({ name: `rank${n}`, folder: "", path: `${n}.excalidraw` })));
  await new Promise(setImmediate);
  assert.deepEqual(names($), Array.from({ length: 8 }, (_, n) => `rank${n}`));
  pending[0].resolve([]);
  await new Promise(setImmediate);
  assert.equal(names($).length, 8);
  $("quickInput").value = "third";
  $("quickInput").fire("input");
  quick.open();
  pending[2].resolve([]);
  await new Promise(setImmediate);
  assert.deepEqual(names($), ["roof", "wall", "New drawing"]);
});

test("Enter runs the highlighted choice and closes the box", () => {
  const { $, quick, done } = setup();
  quick.open();
  $("quickInput").fire("keydown", { key: "ArrowDown" });
  $("quickInput").fire("keydown", { key: "ArrowDown" }); // the action after two drawings
  $("quickInput").fire("keydown", { key: "Enter" });
  assert.deepEqual(done, ["new"]);
  assert.equal($("quickOpen").open, false);
});
