import { test } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import { folderColor, PALETTE, listDrawings, listFolders, matchesSearch } from "../../src/domain/listing.js";
import { isInside } from "../../src/domain/paths.js";
import { entries } from "./fixtures.js";

test("folderColor is stable and comes from the palette", () => {
  assert.equal(folderColor("cours"), folderColor("cours"));
  assert.ok(PALETTE.includes(folderColor("projets")));
  const colors = new Set(["cours", "projets", "perso", "maths", "réseau", "bdd"].map(folderColor));
  assert.ok(colors.size > 1, "different names spread over the palette");
});

test("listDrawings skips hidden and non-drawing files, newest first", () => {
  const modified = new Map([
    ["cours/maths/schéma.excalidraw", new Date("2026-12-01")],
    ["accueil.excalidraw", new Date("2026-12-09")],
  ]);
  const list = listDrawings(entries, modified);
  assert.deepEqual(list.map((d) => d.path), ["accueil.excalidraw", "cours/maths/schéma.excalidraw", "cours/intro.excalidraw"]);
  assert.deepEqual(list[1], { path: "cours/maths/schéma.excalidraw", name: "schéma", folder: "cours/maths", sha: "a", modified: new Date("2026-12-01") });
  assert.equal(list[2].modified, null, "unknown date goes last");
});

test("listFolders gives depth and recursive drawing counts, hidden folders excluded", () => {
  assert.deepEqual(listFolders(entries), [
    { path: "cours", name: "cours", depth: 0, count: 2 },
    { path: "cours/maths", name: "maths", depth: 1, count: 1 },
    { path: "vide", name: "vide", depth: 0, count: 0 },
  ]);
});

test("listFolders does not count drawings hidden under a dot folder", () => {
  const withHidden = [
    { path: "cours", type: "tree", sha: "t" },
    { path: "cours/a.excalidraw", type: "blob", sha: "a" },
    { path: "cours/.brouillons/b.excalidraw", type: "blob", sha: "b" },
  ];
  assert.deepEqual(listFolders(withHidden).map((f) => f.count), [1]);
  assert.equal(listDrawings(withHidden, new Map()).length, 1, "same rule as the grid");
});

test("matchesSearch ignores case and accents, and matches the folder too", () => {
  const d = { name: "Schéma", folder: "cours/maths" };
  assert.ok(matchesSearch(d, "schema"));
  assert.ok(matchesSearch(d, "MATHS"));
  assert.ok(matchesSearch(d, "  "));
  assert.ok(!matchesSearch(d, "physique"));
});

// ---------- properties (R3 of docs/02-requirements.md) ----------

// A random repository: folders (some hidden), drawings and other files inside them, with random dates.
const segment = fc.oneof(fc.constantFrom("a", "b", "cé", ".h"), fc.stringMatching(/^[a-z]{1,3}$/));
const repository = fc.uniqueArray(
  fc.record({
    folder: fc.array(segment, { maxLength: 3 }).map((p) => p.join("/")),
    name: fc.oneof(segment.map((n) => `${n}.excalidraw`), fc.constant("notes.txt"), fc.constant(".keep")),
    day: fc.option(fc.integer({ min: 1, max: 28 }), { nil: null }),
  }),
  { maxLength: 15, selector: (f) => `${f.folder}/${f.name}` },
).map((files) => {
  const blobs = files.map((f, i) => ({ path: f.folder ? `${f.folder}/${f.name}` : f.name, type: "blob", sha: `s${i}` }));
  const trees = [...new Set(files.flatMap((f) => f.folder.split("/").map((_, i, parts) => parts.slice(0, i + 1).join("/"))).filter(Boolean))]
    .map((path) => ({ path, type: "tree", sha: `t-${path}` }));
  const modified = new Map(files.flatMap((f, i) => (f.day ? [[blobs[i].path, new Date(2026, 11, f.day)]] : [])));
  return { entries: [...trees, ...blobs], modified };
});

test("property: a folder's count equals the drawings the grid shows inside it", () => {
  fc.assert(fc.property(repository, ({ entries: repo, modified }) => {
    const grid = listDrawings(repo, modified);
    for (const folder of listFolders(repo)) {
      assert.equal(folder.count, grid.filter((d) => isInside(d.path, folder.path)).length, folder.path);
    }
  }));
});

test("property: the grid shows no hidden path and is ordered newest first", () => {
  fc.assert(fc.property(repository, ({ entries: repo, modified }) => {
    const grid = listDrawings(repo, modified);
    for (const d of grid) assert.ok(!d.path.split("/").some((part) => part.startsWith(".")), d.path);
    for (let i = 1; i < grid.length; i++) assert.ok((grid[i - 1].modified ?? 0) >= (grid[i].modified ?? 0));
  }));
});

test("property: search ignores accents and case", () => {
  const word = fc.stringMatching(/^[a-zéèàçô]{1,8}$/);
  fc.assert(fc.property(word, word, (name, folder) => {
    const drawing = { name, folder };
    const plain = (s) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "");
    assert.ok(matchesSearch(drawing, plain(name).toUpperCase()));
    assert.ok(matchesSearch(drawing, folder.toUpperCase()));
  }));
});
