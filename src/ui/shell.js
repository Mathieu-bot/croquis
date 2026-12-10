// The page frame: which screen is visible, the theme, the save state, error messages and the login form.
import { $ } from "./dom.js";
import { AuthError } from "../ports/storage.js";

const LOGIN_STORE = "croquis";
const THEME_STORE = "croquis-theme";

let theme = localStorage.getItem(THEME_STORE) === "dark" ? "dark" : "light";

export const currentTheme = () => theme;

export function showView(name) {
  $("loading").hidden = true;
  for (const menu of document.querySelectorAll(".menu:popover-open")) menu.hidePopover();
  for (const view of ["login", "home", "editorView"]) $(view).hidden = view !== name;
}

export function showLoading(message) {
  $("loading").textContent = message;
}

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

export const TOKEN_EXPIRED = "Ton jeton est invalide ou a expiré : colle un nouveau jeton.";

export function describeError(err) {
  if (err.status === 403) return "GitHub refuse l'accès : vérifie que le jeton a le droit Contents en écriture sur ce dépôt.";
  if (err.status === 404) return "Introuvable sur GitHub : recharge la page pour voir la liste à jour.";
  return err.status ? `GitHub a refusé l'opération (code ${err.status}), réessaie.` : err.message;
}

// A refused session swaps the screen for the login form; any other error shows in the sync state.
export function showErrorOrLogin(err) {
  if (err instanceof AuthError) return showLogin(TOKEN_EXPIRED);
  console.error(err);
  showSync("error", describeError(err));
}

export function showAccount(owner) {
  $("avatar").textContent = owner.slice(0, 1).toUpperCase();
  $("accountName").textContent = owner;
}

// ---------- login ----------

export const savedLogin = () => JSON.parse(localStorage.getItem(LOGIN_STORE) || "null");

export function showLogin(message = "") {
  showView("login");
  const saved = savedLogin() || {};
  $("owner").value = saved.owner || "";
  $("repo").value = saved.repo || "croquis-dessins";
  $("token").value = "";
  $("loginError").textContent = message;
}

/** Wires the login form, the theme switch and sign-out. */
export function setupShell({ connect, engine }) {
  $("login").addEventListener("submit", async (e) => {
    e.preventDefault();
    const config = { owner: $("owner").value.trim(), repo: $("repo").value.trim(), token: $("token").value.trim() };
    try {
      await connect(config);
      localStorage.setItem(LOGIN_STORE, JSON.stringify(config));
    } catch (err) {
      $("loginError").textContent =
        err instanceof AuthError ? "Jeton refusé par GitHub : vérifie qu'il est complet et pas expiré."
        : err.status === 404 ? "Dépôt introuvable : vérifie le nom, et que le jeton a accès à ce dépôt."
        : err.status === 409 ? "Ce dépôt est vide : ajoute-lui un README sur GitHub, puis réessaie."
        : `Connexion impossible (${err.message}).`;
    }
  });

  $("logout").addEventListener("click", async () => {
    await engine.flush();
    if (engine.current?.dirty) return showSync("error", "Le dessin ouvert n'est pas enregistré : déconnexion annulée, réessaie dans un instant.");
    localStorage.removeItem(LOGIN_STORE);
    location.hash = "";
    location.reload();
  });

  $("toggleTheme").addEventListener("click", () => {
    saveAndApplyTheme(theme === "dark" ? "light" : "dark");
    $("accountMenu").hidePopover();
  });
}
