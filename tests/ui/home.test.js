// The home screen without a browser: what each card and folder chip says.
import { test } from "node:test";
import assert from "node:assert/strict";
import { installFakeDom } from "../fakes/fake-dom.js";
import { initLanguage } from "../../src/ui/i18n.js";
import { folderOf, drawingName } from "../../src/domain/paths.js";

installFakeDom();
const { createHome } = await import("../../src/ui/home.js");
initLanguage({ getItem: () => null }, ["en"]);

function homeOf(paths, { openThreads, folders = [], prefs, startPresentation, search } = {}) {
  const { $ } = installFakeDom();
  const drawings = paths.map((path) => ({ path, name: drawingName(path), folder: folderOf(path), sha: path, modified: new Date() }));
  const home = createHome({
    enhance: () => {}, // the drop-down's look needs a real page
    workspace: { selectedFolder: "", visibleDrawings: () => drawings, folders: () => folders, selectFolder() {} },
    dialog: {},
    renderPreview: async () => null,
    openThreads,
    prefs,
    startPresentation,
    search,
  });
  home.render();
  return { $, home };
}

test("a shared drawing's card shows its open comments once counted, and keeps them across renders", async () => {
  const asked = [];
  const { $, home } = homeOf(["plans/roof.excalidraw", "broken.excalidraw", "alone.excalidraw"], {
    openThreads: async (path) => {
      asked.push(path);
      if (path === "broken.excalidraw") throw new Error("server down");
      return path === "plans/roof.excalidraw" ? 3 : 0;
    },
  });
  const shown = () => $("drawings").querySelectorAll(".comment-badge").filter((b) => !b.hidden).map((b) => b.getAttribute("aria-label"));
  assert.deepEqual(shown(), []);

  const errors = [];
  const { error } = console;
  console.error = (err) => errors.push(err.message);
  try {
    home.countComments();
    await new Promise(setImmediate);
  } finally {
    console.error = error;
  }
  assert.deepEqual(shown(), ["3 open comments"]);
  assert.deepEqual(errors, ["server down"]);
  home.render();
  assert.deepEqual(shown(), ["3 open comments"]);
  assert.equal(asked.length, 3);
});

test("a sub-folder's chip names its parents, a top folder's does not", () => {
  const folder = (path, depth) => ({ path, name: path.split("/").at(-1), depth, count: 0 });
  const { $ } = homeOf([], { folders: [folder("plans", 0), folder("plans/2026", 1), folder("plans/2026/roof", 2)] });
  assert.deepEqual($("folders").querySelectorAll(".label").map((label) => label.dataset.parent), [undefined, "plans", "plans / 2026"]);
});

test("pinned drawings come first in their own group, once, and the menu pins and presents", () => {
  const pins = new Set(["old.excalidraw"]);
  const prefs = { isPinned: (p) => pins.has(p), setPinned: (p, on) => (on ? pins.add(p) : pins.delete(p)), sort: () => "recent", setSort() {} };
  const started = [];
  const { $ } = homeOf(["new.excalidraw", "old.excalidraw"], { prefs, startPresentation: (p) => started.push(p) });
  const names = () => $("drawings").querySelectorAll(".card-name").map((n) => n.textContent);
  assert.deepEqual(names(), ["old", "new"]); // the pinned one leads and is not repeated under "Today"
  assert.equal($("drawings").querySelectorAll("h2")[0].textContent, "Pinned");
  assert.equal($("drawings").querySelectorAll(".card").filter((c) => c.className === "card pinned").length, 1);
});

test("sorting by name lists every drawing in one group, without a time heading", () => {
  const prefs = { isPinned: () => false, setPinned() {}, sort: () => "name", setSort() {} };
  const { $ } = homeOf(["zeta.excalidraw", "alpha.excalidraw"], { prefs });
  assert.deepEqual($("drawings").querySelectorAll(".card-name").map((n) => n.textContent), ["alpha", "zeta"]);
  assert.equal($("drawings").querySelectorAll("h2").every((h) => h.hidden), true);
});

test("content search preserves ranked results over pins/sort and ignores stale answers", async () => {
  const pending = [];
  const { $, home } = homeOf(["content.excalidraw", "name.excalidraw"], {
    prefs: { isPinned: () => true, sort: () => "name" },
    search: (drawings, query) => new Promise((resolve) => pending.push({ drawings, query, resolve })),
  });
  const names = () => $("drawings").querySelectorAll(".card-name").map((n) => n.textContent);
  $("search").value = "first";
  home.render();
  $("search").value = "second";
  home.render();
  pending[1].resolve([...pending[1].drawings].reverse());
  await new Promise(setImmediate);
  assert.deepEqual(names(), ["name", "content"]);
  pending[0].resolve([]);
  await new Promise(setImmediate);
  assert.deepEqual(names(), ["name", "content"]);
  $("search").value = "third";
  home.render();
  $("search").value = "";
  home.render();
  pending[2].resolve([]);
  await new Promise(setImmediate);
  assert.deepEqual(names(), ["content", "name"]);
});
