// The fake must keep the storage contract, or every test built on it proves nothing.
import { test } from "node:test";
import assert from "node:assert/strict";
import { AuthError, ConflictError } from "../../src/ports/storage.js";
import { createFakeStorage } from "./fake-storage.js";

test("write applies only on the expected version, and creating an existing path fails", async () => {
  const fake = createFakeStorage({ "a.excalidraw": "one" });
  const { entries } = await fake.storage.list();
  const sha = entries.find((e) => e.path === "a.excalidraw").sha;
  const next = await fake.storage.write("a.excalidraw", "two", sha);
  await assert.rejects(fake.storage.write("a.excalidraw", "three", sha), ConflictError);
  await assert.rejects(fake.storage.write("a.excalidraw", "three", undefined), ConflictError);
  assert.equal(fake.textAt("a.excalidraw"), "two");
  assert.equal(await fake.storage.read(next), "two");
});

test("apply changes everything or nothing, and refuses a stale base", async () => {
  const fake = createFakeStorage({ "d/a.excalidraw": "a", "d/b.excalidraw": "b" });
  const { entries, base } = await fake.storage.list();
  const sha = (p) => entries.find((e) => e.path === p).sha;
  fake.externalWrite("other.excalidraw", "x");
  const move = [{ path: "e/a.excalidraw", sha: sha("d/a.excalidraw") }, { path: "d/a.excalidraw", sha: null }];
  await assert.rejects(fake.storage.apply(move, base, "move"), ConflictError);
  assert.deepEqual(fake.paths(), ["d/a.excalidraw", "d/b.excalidraw", "other.excalidraw"]);
  await fake.storage.apply(move, (await fake.storage.list()).base, "move");
  assert.deepEqual(fake.paths(), ["d/b.excalidraw", "e/a.excalidraw", "other.excalidraw"]);
});

test("listing shows folders as trees and is complete", async () => {
  const fake = createFakeStorage({ "x/y/z.excalidraw": "" });
  const { entries, complete } = await fake.storage.list();
  assert.ok(complete);
  assert.deepEqual(entries.filter((e) => e.type === "tree").map((e) => e.path), ["x", "x/y"]);
});

test("queued failures play in order, then operations succeed again", async () => {
  const fake = createFakeStorage();
  fake.failNext("network", "auth");
  await assert.rejects(fake.storage.list(), /Pas de connexion/);
  await assert.rejects(fake.storage.list(), AuthError);
  await fake.storage.list();
  assert.deepEqual(fake.calls, ["list", "list", "list"]);
});

test("overlapping operations are counted", async () => {
  const fake = createFakeStorage();
  await Promise.all([fake.storage.list(), fake.storage.list()]);
  assert.equal(fake.maxActive, 2);
});
