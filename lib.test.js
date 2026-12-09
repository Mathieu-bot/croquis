import { test } from "node:test";
import assert from "node:assert/strict";
import { buildTree, isDrawing, validName, joinPath, movePaths, toBase64, conflictPath } from "./lib.js";

const entries = [
  { path: "README.md", type: "blob", sha: "r" },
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

test("buildTree nests folders, lists folders first and hides non-drawings", () => {
  const root = buildTree(entries);
  assert.deepEqual(root.folders.map((f) => f.name), ["cours", "vide"]);
  assert.deepEqual(root.drawings.map((d) => d.path), ["accueil.excalidraw"]);
  const cours = root.folders[0];
  assert.deepEqual(cours.drawings.map((d) => d.name), ["intro"]);
  assert.equal(cours.folders[0].path, "cours/maths");
  assert.deepEqual(cours.folders[0].drawings.map((d) => d.name), ["schéma"]);
  assert.equal(root.folders[1].drawings.length, 0);
});

test("isDrawing and joinPath", () => {
  assert.ok(isDrawing("a/b.excalidraw"));
  assert.ok(!isDrawing("a/.keep"));
  assert.equal(joinPath("", "x"), "x");
  assert.equal(joinPath("a/b", "x"), "a/b/x");
});

test("validName rejects empty, separators, dot-prefixed and parent refs", () => {
  for (const bad of ["", "  ", "a/b", "a\\b", ".cache", "..", "a..b"]) assert.equal(validName(bad), false, bad);
  for (const ok of ["Maths", "schéma 2", "idée 💡"]) assert.equal(validName(ok), true, ok);
});

test("movePaths renames a whole folder including .keep files", () => {
  const changes = movePaths(entries, "cours", "école/cours");
  assert.deepEqual(changes, [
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
