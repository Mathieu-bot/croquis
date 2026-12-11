// The page frame: the theme, the save state, error messages, the account card and sign-out.
import { $, runBusy } from "./dom.js";
import { AuthError, ConflictError } from "../ports/storage.js";
import { UserError } from "../domain/errors.js";
import { enhanceSelect } from "./select.js";
import { t, chooseLanguage, translatePage, languageAmong, OWN_LANGUAGES } from "./i18n.js";
import { showLogin } from "./sign-in-screen.js";

const THEME_STORE = "croquis-theme";

let theme = localStorage.getItem(THEME_STORE) === "dark" ? "dark" : "light";

export const currentTheme = () => theme;

export function saveAndApplyTheme(next) {
  theme = next;
  localStorage.setItem(THEME_STORE, next);
  document.documentElement.dataset.theme = next;
  showThemeLabel();
}

const SUN = "M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 2v2M12 20v2M4 12H2M22 12h-2M5 5l1.5 1.5M17.5 17.5 19 19M19 5l-1.5 1.5M6.5 17.5 5 19";
const MOON = "M12 3a6.5 6.5 0 0 0 9 9 9 9 0 1 1-9-9z";

function showThemeLabel() {
  const dark = theme === "dark";
  $("toggleTheme").querySelector("path").setAttribute("d", dark ? SUN : MOON);
  $("toggleTheme").querySelector("span").textContent = t(dark ? "menu.themeLight" : "menu.themeDark");
}

// Shows the save state in the home account card and in the editor island.
export const showSync = (state, key = "") => paintSync(state, t(key || (state === "saved" ? "sync.synced" : "sync.saving")), key && t(key));

function paintSync(state, home, editor) {
  for (const box of document.querySelectorAll(".sync")) box.dataset.state = state;
  $("homeSync").textContent = home;
  $("editorSync").textContent = editor;
}

export function describeError(err) {
  if (err instanceof UserError) return t(err.key, err.params);
  if (err instanceof ConflictError) return t("error.changedElsewhere");
  if (err.status === 403) return t("error.forbidden");
  if (err.status === 404) return t("error.notFound");
  return err.status ? t("error.refused", { status: err.status }) : err.message;
}

// A refused session swaps the screen for the login form; any other error shows in the sync state.
export function showErrorOrLogin(err) {
  if (err instanceof AuthError) return showLogin(t("error.sessionEnded"));
  console.error(err);
  const text = describeError(err);
  paintSync("error", text, text);
}

// The account card: the GitHub profile picture, once it has loaded (until then, or offline, the initial).
export function showAccount(owner) {
  $("avatar").textContent = owner.slice(0, 1).toUpperCase();
  $("accountName").textContent = owner;
  const picture = new Image();
  picture.alt = "";
  picture.onload = () => $("accountName").textContent === owner && $("avatar").replaceChildren(picture);
  picture.src = `https://avatars.githubusercontent.com/${encodeURIComponent(owner)}?s=64`;
}

/** Fills the account menu's language list, with each language named in itself. */
export function showLanguages(languages) {
  $("language").replaceChildren(...languages.map(({ code, label }) => new Option(label, code)));
  $("language").value = languageAmong(languages.map((l) => l.code));
}

/**
 * Wires the language list, the theme switch and sign-out; returns the way to change language from elsewhere.
 * @param {object} deps
 * @param {() => void} deps.signOut   forgets the session
 * @param {() => Promise<boolean>} deps.hasDrafts   whether edits still wait on this device
 * @param {() => void} deps.onLanguageChange   redraws the texts written by script
 */
export function setupShell({ signOut, engine, hasDrafts, onLanguageChange }) {
  // The choice is stored, then everything written by script is redrawn.
  function setLanguage(code) {
    $("language").value = code;
    chooseLanguage(code, localStorage);
    translatePage();
    showThemeLabel();
    if (document.querySelector(".sync").dataset.state === "saved") showSync("saved");
    // shortcut: an error or a pending message keeps its language until the next change of state; re-translate it if that ever bothers.
    onLanguageChange();
  }

  showLanguages(OWN_LANGUAGES);
  enhanceSelect($("language"));
  $("language").addEventListener("change", () => setLanguage($("language").value));

  $("logout").addEventListener("click", () => runBusy($("logout"), t("sync.saving"), async () => {
    await engine.flush();
    if (engine.current?.dirty || (await hasDrafts())) return showSync("error", "error.logoutUnsaved");
    await signOut();
    location.hash = "";
    location.reload();
  }));

  $("toggleTheme").addEventListener("click", () => {
    saveAndApplyTheme(theme === "dark" ? "light" : "dark");
    $("accountMenu").hidePopover();
  });

  return { setLanguage };
}
