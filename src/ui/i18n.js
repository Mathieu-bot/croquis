// Skizz's own texts in the screen language (R13). The editor translates itself (adapters/editor.js).
import fr from "./locales/fr.js";
import en from "./locales/en.js";

const DICTIONARIES = { fr, en };

const LANGUAGE_STORE = "skizz-language"; // an editor language code, once picked in the account menu

// The menu's list until the editor's own, longer one has loaded.
export const OWN_LANGUAGES = [{ code: "fr-FR", label: "Français" }, { code: "en", label: "English" }];

let language = "fr"; // "fr" | "en": the language of Skizz's own texts
let wanted = ["fr"]; // language tags, preferred first

export const uiLanguage = () => language;

/** The one of `codes` that best fits `tags` (preferred first): the same tag, else the same language; else English. */
export function matchLanguage(tags, codes) {
  for (const tag of tags) {
    const lower = tag.toLowerCase();
    const base = lower.split("-")[0];
    const sameBase = codes.filter((code) => code.toLowerCase().split("-")[0] === base);
    const found = codes.find((code) => code.toLowerCase() === lower)
      ?? sameBase.find((code) => code.toLowerCase() === `${base}-${base}`) ?? sameBase[0];
    if (found) return found;
  }
  return "en";
}

/** The one of `codes` that fits the user's language: how the editor, with its many languages, picks. */
export const languageAmong = (codes) => matchLanguage(wanted, codes);

function follow(tags) {
  wanted = tags.length ? tags : ["fr"];
  language = wanted[0].toLowerCase().startsWith("fr") ? "fr" : "en";
}

/** The language picked on this device, or else the browser's. */
export function initLanguage(store, browserLanguages) {
  const picked = store.getItem(LANGUAGE_STORE);
  follow(picked ? [picked] : browserLanguages);
}

export function chooseLanguage(code, store) {
  store.setItem(LANGUAGE_STORE, code);
  follow([code]);
}

/** The text of `key` with its `{placeholders}` filled; English, then the key itself, when it is missing. */
export const t = (key, params = {}) =>
  (DICTIONARIES[language][key] ?? en[key] ?? key).replace(/\{(\w+)\}/g, (whole, name) => params[name] ?? whole);

/** The "one" or "other" form of `key` for `n`; French counts 0 as one. */
export const plural = (key, n) => t(`${key}.${new Intl.PluralRules(language).select(n) === "one" ? "one" : "other"}`, { n });

// The markup carries its keys: data-t (text), data-t-label, data-t-title, data-t-placeholder.
const ATTRIBUTES = { "data-t-label": "aria-label", "data-t-title": "title", "data-t-placeholder": "placeholder" };

export function translatePage(root = document) {
  for (const element of root.querySelectorAll("[data-t]")) element.textContent = t(element.dataset.t);
  for (const [source, target] of Object.entries(ATTRIBUTES)) {
    for (const element of root.querySelectorAll(`[${source}]`)) element.setAttribute(target, t(element.getAttribute(source)));
  }
  document.documentElement.lang = language;
}
