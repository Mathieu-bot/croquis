import { test } from "node:test";
import assert from "node:assert/strict";
import {
  isDrawing, validName, joinPath, isInside, folderOf, baseName, drawingName, drawingPath, folderColor, PALETTE,
  listDrawings, listFolders, matchesSearch, relativeTime, groupByRecency,
  movePaths, toBase64, conflictPath,
} from "./lib.js";

const entries = [
  { path: "README.md", type: "blob", sha: "r" },
  { path: ".croquis", type: "tree", sha: "h" },
  { path: ".croquis/library.excalidrawlib", type: "blob", sha: "l" },
  { path: "cours", type: "tree", sha: "t1" },
  { path: "cours/maths", type: "tree", sha: "t2" },
  { path: "cours/maths/schéma.excalidraw", type: "blob", sha: "a" },
  { path: "cours/maths/.keep", type: "blob", sha: "k" },
  { path: "cours/intro.excalidraw", type: "blob", sha: "b" },
  { path: "vide", type: "tree", sha: "t3" },
  { path: "vide/.keep", type: "blob", sha: "k2" },
  { path: "accueil.excalidraw", type: "blob", sha: "c" },
  { path: "notes.txt", type: "blob", sha: "n" },
];

test("path helpers", () => {
  assert.ok(isDrawing("a/b.excalidraw"));
  assert.ok(!isDrawing("a/.keep"));
  assert.equal(joinPath("", "x"), "x");
  assert.equal(joinPath("a/b", "x"), "a/b/x");
  assert.equal(folderOf("a/b/c.excalidraw"), "a/b");
  assert.equal(folderOf("c.excalidraw"), "");
  assert.equal(drawingName("a/b/c d.excalidraw"), "c d");
  assert.equal(baseName("a/b/c"), "c");
  assert.equal(drawingPath("a/b", "c d"), "a/b/c d.excalidraw");
  assert.equal(drawingName(drawingPath("", "x")), "x");
  assert.ok(isInside("cours/maths/x", "cours"));
  assert.ok(isInside("cours", "cours"));
  assert.ok(!isInside("coursier/x", "cours"), "a shared prefix is not a parent folder");
});

test("validName rejects empty, separators, dot-prefixed and parent refs", () => {
  for (const bad of ["", "  ", "a/b", "a\\b", ".cache", "..", "a..b"]) assert.equal(validName(bad), false, bad);
  for (const ok of ["Maths", "schéma 2", "idée 💡"]) assert.equal(validName(ok), true, ok);
});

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

test("relativeTime", () => {
  const now = new Date(2026, 11, 9, 15, 0);
  assert.equal(relativeTime(new Date(2026, 11, 9, 14, 59, 40), now), "à l'instant");
  assert.equal(relativeTime(new Date(2026, 11, 9, 14, 35), now), "il y a 25 min");
  assert.equal(relativeTime(new Date(2026, 11, 9, 12, 0), now), "il y a 3 h");
  assert.equal(relativeTime(new Date(2026, 11, 8, 20, 0), now), "hier");
  assert.equal(relativeTime(new Date(2026, 11, 5, 9, 0), now), "il y a 4 j");
  assert.equal(relativeTime(new Date(2026, 10, 28), now), "28 nov.");
  assert.equal(relativeTime(new Date(2025, 10, 28), now), "28 nov. 2025");
  assert.equal(relativeTime(null, now), "");
});

test("groupByRecency keeps order and drops empty groups", () => {
  const now = new Date(2026, 11, 9, 15, 0);
  const d = (name, date) => ({ name, modified: date });
  const groups = groupByRecency([d("a", new Date(2026, 11, 9, 8)), d("b", new Date(2026, 11, 1)), d("c", null)], now);
  assert.deepEqual(groups.map((g) => [g.label, g.drawings.map((x) => x.name)]), [
    ["Aujourd'hui", ["a"]],
    ["Plus tôt", ["b", "c"]],
  ]);
  assert.deepEqual(groupByRecency([d("x", new Date(2026, 11, 7))], now).map((g) => g.label), ["Cette semaine"]);
});

test("movePaths renames a whole folder including .keep files", () => {
  assert.deepEqual(movePaths(entries, "cours", "école/cours"), [
    { from: "cours/maths/schéma.excalidraw", to: "école/cours/maths/schéma.excalidraw", sha: "a" },
    { from: "cours/maths/.keep", to: "école/cours/maths/.keep", sha: "k" },
    { from: "cours/intro.excalidraw", to: "école/cours/intro.excalidraw", sha: "b" },
  ]);
});

test("movePaths moves a single drawing and refuses bad targets", () => {
  assert.deepEqual(movePaths(entries, "accueil.excalidraw", "vide/accueil.excalidraw"), [
    { from: "accueil.excalidraw", to: "vide/accueil.excalidraw", sha: "c" },
  ]);
  assert.throws(() => movePaths(entries, "cours", "cours/maths/cours"), /dans lui-même/);
  assert.throws(() => movePaths(entries, "accueil.excalidraw", "cours/intro.excalidraw"), /existe déjà/);
  assert.throws(() => movePaths(entries, "absent", "x"), /introuvable/);
});

test("toBase64 encodes UTF-8 text", () => {
  assert.equal(toBase64("é💡"), Buffer.from("é💡", "utf8").toString("base64"));
  const big = "à".repeat(100000);
  assert.equal(toBase64(big), Buffer.from(big, "utf8").toString("base64"));
});

test("conflictPath inserts a dated suffix before the extension", () => {
  const d = new Date(2026, 11, 9, 14, 5, 7);
  assert.equal(conflictPath("a/b.excalidraw", d), "a/b (conflit 2026-12-09 14h05m07s).excalidraw");
  assert.notEqual(conflictPath("a/b.excalidraw", d), conflictPath("a/b.excalidraw", new Date(2026, 11, 9, 14, 5, 8)));
});
