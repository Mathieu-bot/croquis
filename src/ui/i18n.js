// Skizz's own texts in the screen language (R13). The editor translates itself (adapters/editor.js).
import fr from "./locales/fr.js";
import en from "./locales/en.js";

const DICTIONARIES = { fr, en };

let language = "fr"; // "fr" | "en"

export const uiLanguage = () => language;
export const setUiLanguage = (code) => void (language = code.startsWith("fr") ? "fr" : "en");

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
