// The page frame: the theme, the save state, error messages, the account card and sign-out.
import { $, runBusy } from "./dom.js";
import { AuthError } from "../ports/storage.js";
import { showLogin } from "./sign-in-screen.js";

const THEME_STORE = "croquis-theme";

let theme = localStorage.getItem(THEME_STORE) === "dark" ? "dark" : "light";

export const currentTheme = () => theme;

export function saveAndApplyTheme(next) {
  theme = next;
  localStorage.setItem(THEME_STORE, next);
  document.documentElement.dataset.theme = next;
  $("toggleTheme").textContent = next === "dark" ? "Thème clair" : "Thème sombre";
}

// Shows the save state in the home account card and in the editor island.
export function showSync(state, message = "") {
  for (const box of document.querySelectorAll(".sync")) box.dataset.state = state;
  $("homeSync").textContent = message || (state === "saved" ? "Synchronisé · privé" : "Enregistrement…");
  $("editorSync").textContent = message;
}

export const SESSION_ENDED = "Ta session GitHub a pris fin : reconnecte-toi. Ce qui est ouvert reste ouvert, et une modification en attente sera enregistrée.";

export function describeError(err) {
  if (err.status === 403) return "GitHub refuse l'accès : vérifie que Skizz est installé sur ce dépôt.";
  if (err.status === 404) return "Introuvable sur GitHub : recharge la page pour voir la liste à jour.";
  return err.status ? `GitHub a refusé l'opération (code ${err.status}), réessaie.` : err.message;
}

// A refused session swaps the screen for the login form; any other error shows in the sync state.
export function showErrorOrLogin(err) {
  if (err instanceof AuthError) return showLogin(SESSION_ENDED);
  console.error(err);
  showSync("error", describeError(err));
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

/**
 * Wires the theme switch and sign-out.
 * @param {object} deps
 * @param {() => void} deps.signOut   forgets the session
 */
export function setupShell({ signOut, engine }) {
  $("logout").addEventListener("click", () => runBusy($("logout"), "Enregistrement…", async () => {
    await engine.flush();
    if (engine.current?.dirty) return showSync("error", "Le dessin ouvert n'est pas enregistré : déconnexion annulée, réessaie dans un instant.");
    signOut();
    location.hash = "";
    location.reload();
  }));

  $("toggleTheme").addEventListener("click", () => {
    saveAndApplyTheme(theme === "dark" ? "light" : "dark");
    $("accountMenu").hidePopover();
  });
}
