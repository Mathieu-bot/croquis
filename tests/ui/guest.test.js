// The name suggested to a guest: an animal and an adjective from the screen language's lists.
import { test } from "node:test";
import assert from "node:assert/strict";
import { suggestName } from "../../src/ui/guest.js";
import { initLanguage } from "../../src/ui/i18n.js";

const store = { getItem: () => null };

test("a guest is offered a name in the screen language, from both lists", () => {
  initLanguage(store, ["fr"]);
  assert.equal(suggestName(() => 0), "Loutre Agile");
  assert.equal(suggestName(() => 0.999), "Écureuil Énergique");
  initLanguage(store, ["en"]);
  assert.equal(suggestName(() => 0), "Agile Otter");
});
