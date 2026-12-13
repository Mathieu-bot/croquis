import { test } from "node:test";
import assert from "node:assert/strict";
import { textsOf, matches } from "../../src/domain/text-index.js";

test("indexes original text, both frame kinds and notes, never deleted elements or other data", () => {
  const json = JSON.stringify({ elements: [
    { type: "text", text: "wrapped", originalText: "École entière" },
    { type: "text", text: "Fallback" },
    { type: "frame", name: "Budget", customData: { notes: "Prévisions" } },
    { type: "magicframe", name: "Vision" },
    { type: "rectangle", name: "not-a-frame", customData: { notes: "À retenir" } },
    { type: "text", text: "deleted", isDeleted: true, customData: { notes: "secret" } },
    { type: "frame", name: "deleted-frame", isDeleted: true },
    { type: "image", link: "https://hidden", customData: { comments: "hidden" } },
  ], files: { text: "hidden" } });
  assert.equal(textsOf(json), "École entière\nFallback\nBudget\nPrévisions\nVision\nÀ retenir");
  assert.equal(matches(textsOf(json), " ECOLE ENTIERE "), true);
  assert.equal(matches(textsOf(json), "previsions"), true);
  assert.equal(matches(textsOf(json), "absent"), false);
  assert.equal(matches(textsOf(json), ""), true);
});

test("malformed drawings are rejected; malformed elements and non-string fields are ignored", () => {
  for (const json of ["broken", "null", "[]", "{}", '{"elements":{}}']) assert.throws(() => textsOf(json));
  assert.equal(textsOf(JSON.stringify({ elements: [null, 3, [], { type: "text", text: 42 }, { type: "frame", name: {} }, { type: "rectangle", customData: { notes: [] } }, { type: "text", originalText: "", text: "wrapped" }] })), "");
});
