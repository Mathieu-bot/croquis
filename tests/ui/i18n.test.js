import { test } from "node:test";
import assert from "node:assert/strict";
import { matchLanguage, initLanguage, chooseLanguage, languageAmong, uiLanguage, t, plural } from "../../src/ui/i18n.js";

const CODES = ["en", "de-DE", "fr-FR", "pt-BR", "pt-PT", "zh-CN", "zh-TW"];

const store = () => {
  const kept = new Map();
  return { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v) };
};

test("matchLanguage takes the same tag, then the same language, then english", () => {
  assert.equal(matchLanguage(["pt-br"], CODES), "pt-BR");
  assert.equal(matchLanguage(["fr-CA"], CODES), "fr-FR");
  assert.equal(matchLanguage(["pt"], CODES), "pt-PT");
  assert.equal(matchLanguage(["de"], CODES), "de-DE");
  assert.equal(matchLanguage(["en-US"], CODES), "en");
  assert.equal(matchLanguage(["xx", "zh-TW"], CODES), "zh-TW");
  assert.equal(matchLanguage(["xx"], CODES), "en");
});

test("the picked language wins over the browser's, and Skizz's own texts fall back to english", () => {
  const kept = store();
  initLanguage(kept, ["fr-FR"]);
  assert.equal(uiLanguage(), "fr");
  chooseLanguage("de-DE", kept);
  initLanguage(kept, ["fr-FR"]);
  assert.equal(languageAmong(CODES), "de-DE");
  assert.equal(uiLanguage(), "en");
});

test("plurals and placeholders follow the language, and an unknown key shows itself", () => {
  initLanguage(store(), ["fr"]);
  assert.deepEqual([0, 1, 2].map((n) => plural("count.drawings", n)), ["0 dessin", "1 dessin", "2 dessins"]);
  assert.equal(t("error.exists", { name: "a" }), "« a » existe déjà.");
  initLanguage(store(), ["en"]);
  assert.deepEqual([0, 1, 2].map((n) => plural("count.drawings", n)), ["0 drawings", "1 drawing", "2 drawings"]);
  assert.equal(t("no.such.key"), "no.such.key");
});

test("a count of one never reads as a plural, and an error fits every kind of request", async () => {
  for (const language of ["fr", "en"]) {
    const { default: texts } = await import(`../../src/ui/locales/${language}.js`);
    for (const [key, value] of Object.entries(texts)) {
      if (key.endsWith(".other")) continue;
      assert.doesNotMatch(value.replace(/\{(n|count)\}/g, "1"), /\b1 (dessins|textes|diapos|réponses|commentaires|drawings|texts|slides|replies|comments)\b/, key);
      assert.doesNotMatch(value, /\b(ses|its) \{/, key); // "its 1 drawing"
    }
    assert.doesNotMatch(texts["error.ai.empty"], /schéma|diagram/, language); // said of slides and sheets too
  }
});
