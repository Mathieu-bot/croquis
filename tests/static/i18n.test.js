// Both dictionaries say the same things (R13).
import { test } from "node:test";
import assert from "node:assert/strict";
import fr from "../../src/ui/locales/fr.js";
import en from "../../src/ui/locales/en.js";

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
