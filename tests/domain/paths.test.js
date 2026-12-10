import { test } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import {
  isDrawing, validName, joinPath, isInside, folderOf, baseName, drawingName, drawingPath, movePaths, conflictPath,
} from "../../src/domain/paths.js";
import { entries } from "./fixtures.js";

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
  assert.throws(() => movePaths(entries, "cours", "cours/maths/cours"), /error\.intoItself/);
  assert.throws(() => movePaths(entries, "accueil.excalidraw", "cours/intro.excalidraw"), /error\.exists/);
  assert.throws(() => movePaths(entries, "absent", "x"), /error\.missing/);
});

test("conflictPath inserts a dated suffix before the extension", () => {
  const d = new Date(2026, 11, 9, 14, 5, 7);
  assert.equal(conflictPath("a/b.excalidraw", d), "a/b (conflit 2026-12-09 14h05m07s).excalidraw");
});

// ---------- properties (F5 of docs/03-data-safety.md and R2 of docs/02-requirements.md) ----------

const segment = fc.stringMatching(/^[a-zé0-9 ]{1,6}$/).filter((s) => s.trim() !== "");
const folderPath = fc.array(segment, { minLength: 1, maxLength: 3 }).map((parts) => parts.join("/"));

test("property: a name with a separator, a parent reference or a leading dot is never valid", () => {
  fc.assert(fc.property(fc.string(), fc.constantFrom("/", "\\", ".."), fc.string(), (before, bad, after) => {
    assert.equal(validName(before + bad + after), false);
  }));
  fc.assert(fc.property(fc.string(), (rest) => assert.equal(validName("." + rest), false)));
});

test("property: isInside holds for the folder itself and its children, never for a sibling sharing a prefix", () => {
  fc.assert(fc.property(folderPath, segment, segment, (folder, child, extra) => {
    assert.ok(isInside(folder, folder));
    assert.ok(isInside(`${folder}/${child}`, folder));
    assert.ok(!isInside(`${folder}${extra}`, folder) || extra === "");
  }));
});

test("property: conflict copies of one drawing never collide within a day, and stay drawings", () => {
  const day = new Date(2026, 11, 9).getTime();
  fc.assert(fc.property(folderPath, fc.integer({ min: 0, max: 86398 }), (folder, second) => {
    const path = drawingPath(folder, "plan");
    const first = conflictPath(path, new Date(day + second * 1000));
    const next = conflictPath(path, new Date(day + (second + 1) * 1000));
    assert.notEqual(first, next);
    assert.ok(isDrawing(first) && folderOf(first) === folder);
  }));
});

test("property: a move takes everything inside the source and nothing outside it", () => {
  const tree = fc.uniqueArray(fc.tuple(folderPath, segment), { minLength: 1, maxLength: 12, selector: ([f, n]) => `${f}/${n}` })
    .map((files) => files.map(([folder, name], i) => ({ path: drawingPath(folder, name), type: "blob", sha: `s${i}` })));
  fc.assert(fc.property(tree, fc.nat(), segment, (blobs, pick, target) => {
    const from = folderOf(blobs[pick % blobs.length].path);
    const to = `zz-${target}`;
    const changes = movePaths(blobs, from, to);
    const inside = blobs.filter((b) => isInside(b.path, from));
    assert.deepEqual(changes.map((c) => c.from).sort(), inside.map((b) => b.path).sort());
    for (const c of changes) assert.equal(c.to, to + c.from.slice(from.length));
  }));
});

test("property: a move into itself, or onto an existing path, is refused", () => {
  fc.assert(fc.property(folderPath, segment, (folder, child) => {
    const blobs = [{ path: drawingPath(folder, "a"), type: "blob", sha: "1" }, { path: drawingPath(folder, "b"), type: "blob", sha: "2" }];
    assert.throws(() => movePaths(blobs, folder, `${folder}/${child}`), /error\.intoItself/);
    assert.throws(() => movePaths(blobs, blobs[0].path, blobs[1].path), /error\.exists/);
  }));
});
