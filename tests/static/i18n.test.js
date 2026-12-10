// Both dictionaries say the same things (R13).
import { test } from "node:test";
import assert from "node:assert/strict";
import fr from "../../src/ui/locales/fr.js";
import en from "../../src/ui/locales/en.js";
import { join } from "node:path";
import { sourceFiles, read, rel, withoutComments, ROOT } from "./source.js";

// i18n.js names each language in itself ("Français").
const files = sourceFiles().filter((path) => !rel(path).startsWith("src/ui/locales/"));
const code = files.map((path) => withoutComments(read(path))).join("\n");
const page = read(join(ROOT, "index.html"));

const placeholders = (text) => (text.match(/\{\w+\}/g) ?? []).sort().join();

test("french and english have the same keys", () => {
  assert.deepEqual(Object.keys(fr).sort(), Object.keys(en).sort());
});

test("no text is empty, and both languages take the same placeholders", () => {
  for (const key of Object.keys(en)) {
    assert.ok(fr[key]?.trim() && en[key]?.trim(), `${key} is empty`);
    assert.equal(placeholders(fr[key]), placeholders(en[key]), key);
  }
});

// Where the code and the page name a key: t(), plural(), new UserError(), onStatus() and data-t*.
const used = [
  ...code.matchAll(/(?:\bt|\bnew UserError|\bshowSync|\bonStatus)\(\s*(?:"\w+",\s*)?"([\w.]+)"/g),
  ...page.matchAll(/data-t(?:-\w+)?="([\w.]+)"/g),
].map((m) => m[1]).filter((key) => key.includes("."));
const plurals = [...code.matchAll(/\bplural\(\s*"([\w.]+)"/g)].flatMap((m) => [`${m[1]}.one`, `${m[1]}.other`]);

test("every key the code and the page name exists", () => {
  assert.deepEqual([...used, ...plurals].filter((key) => !(key in en)), []);
});

test("every key of the dictionaries is used", () => {
  const dead = Object.keys(en).filter((key) => !plurals.includes(key) && !code.includes(`"${key}"`) && !page.includes(`"${key}"`));
  assert.deepEqual(dead, []);
});

test("no French text is left outside the dictionaries", () => {
  // shortcut: spots French by its accents and guillemets; a plain sentence without any would pass.
  const accented = /(["'`])(?:(?!\1)[^\\\n]|\\.)*?[«»À-ÖØ-öø-ÿ](?:(?!\1)[^\\\n]|\\.)*?\1/g;
  assert.deepEqual(files.flatMap((path) => [...withoutComments(read(path)).matchAll(accented)].map((m) => `${rel(path)}: ${m[0]}`)).filter((line) => !line.endsWith(': "Français"')), []);
});
