// main.js hands the app a storage handle that relays a list of methods: one left out is silently missing.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

const src = new URL("../../src/", import.meta.url);
const read = (path) => readFileSync(new URL(path, src), "utf8");

test("the storage handle relays every method the app calls", () => {
  const relayed = JSON.parse(read("main.js").match(/const storage = Object\.fromEntries\((\[[^\]]*\])/)[1]);
  const used = ["app", "ui"].flatMap((dir) => readdirSync(new URL(`${dir}/`, src)).filter((file) => file.endsWith(".js"))
    .flatMap((file) => [...read(`${dir}/${file}`).matchAll(/\bstorage\??\.(\w+)(?:\?\.)?\(/g)].map((m) => m[1])));
  assert.deepEqual([...new Set(used)].filter((name) => !relayed.includes(name)), []);
});
