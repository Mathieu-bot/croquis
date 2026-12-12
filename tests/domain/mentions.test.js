import { test } from "node:test";
import assert from "node:assert/strict";
import { pieces, mentions, candidates, asMention } from "../../src/domain/mentions.js";

test("a text is cut into plain pieces and mentions", () => {
  assert.deepEqual(pieces("Salut @Loutre_Agile, vu ? (@bob)"), [
    { text: "Salut " }, { text: "@Loutre_Agile", mention: "Loutre_Agile" }, { text: ", vu ? (" }, { text: "@bob", mention: "bob" }, { text: ")" },
  ]);
  assert.deepEqual(pieces("rien ici"), [{ text: "rien ici" }]);
});

test("an e-mail address or a lone @ is not a mention", () => {
  assert.equal(pieces("écris à jo@example.com ou @ ici").some((p) => p.mention), false);
});

test("a mention is of the whole name, without case, with underscores for spaces", () => {
  assert.equal(mentions("cc @loutre_agile", "Loutre Agile"), true);
  assert.equal(mentions("cc @anna", "Ann"), false);
  assert.equal(mentions("cc @Ann.", "ann"), true); // the full stop ends the sentence
  assert.equal(mentions("cc @Ann", ""), false);
  assert.equal(asMention(" Loutre   Agile "), "Loutre_Agile");
});

test("candidates are the authors on the threads, once, the closest first", () => {
  const threads = [
    { author: "Bob", replies: [{ author: "alice" }, { author: "Bob" }] },
    { author: "Boo", replies: [] },
    { author: "", replies: [{ author: "Carol Bo" }] },
  ];
  assert.deepEqual(candidates(threads), ["alice", "Bob", "Boo", "Carol Bo"]);
  assert.deepEqual(candidates(threads, "bo"), ["Bob", "Boo", "Carol Bo"]);
  assert.deepEqual(candidates(threads, "zzz"), []);
});
