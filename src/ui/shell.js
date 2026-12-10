// The page frame: which screen is visible, the theme, the save state, error messages and the login form.
import { $ } from "./dom.js";
import { AuthError } from "../ports/storage.js";

const THEME_STORE = "croquis-theme";

let theme = localStorage.getItem(THEME_STORE) === "dark" ? "dark" : "light";

export const currentTheme = () => theme;

export function showView(name) {
  $("loading").hidden = true;
  for (const menu of document.querySelectorAll(".menu:popover-open")) menu.hidePopover();
  for (const view of ["login", "home", "editorView"]) $(view).hidden = view !== name;
}

/** The loading screen, alone, with what is happening. */
export function showLoading(message) {
  showView(null);
  $("loading").hidden = false;
  $("loadingText").textContent = message;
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

export function showAccount(owner) {
  $("avatar").textContent = owner.slice(0, 1).toUpperCase();
  $("accountName").textContent = owner;
}

// ---------- sign-in ----------

export function showLogin(message = "") {
  showView("login");
  showLoginStatus("");
  $("signInSteps").hidden = true;
  $("repoChoices").hidden = true;
  $("signInGitHub").hidden = false;
  $("loginError").textContent = message;
}

const SIGN_IN_STEPS = ["github", "repo", "open"];

/**
 * Shows sign-in as a list of steps in place of the button, `step` being the one in progress.
 * @param {"github" | "repo" | "open"} step
 * @param {string} [hint]   what the user should do now, shown under the steps
 * @param {{ label: string, run: () => void }[]} [actions]   link-like buttons after the hint
 */
export function showSignInStep(step, hint = "", actions = []) {
  showView("login");
  $("signInGitHub").hidden = true;
  $("repoChoices").hidden = true;
  $("loginError").textContent = "";
  const current = SIGN_IN_STEPS.indexOf(step);
  for (const item of $("signInSteps").children) {
    const index = SIGN_IN_STEPS.indexOf(item.dataset.step);
    item.dataset.state = index < current ? "done" : index === current ? "active" : "todo";
  }
  $("signInSteps").hidden = false;
  showLoginStatus(hint, actions);
}

function showLoginStatus(message, actions = []) {
  $("loginStatus").textContent = message;
  if (!actions.length) return;
  const row = document.createElement("span");
  row.className = "actions";
  for (const action of actions) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = action.label;
    button.addEventListener("click", action.run);
    row.append(button);
  }
  $("loginStatus").append(row);
}

/** Lists the repositories Skizz is installed on, and calls `pick` with the one the user clicks. */
export function showRepoChoices(choices, pick) {
  showView("login");
  showLoginStatus("");
  $("signInGitHub").hidden = true;
  $("signInSteps").hidden = true;
  $("repoList").replaceChildren(...choices.map((repo) => {
    const button = document.createElement("button");
    button.className = "secondary";
    button.textContent = `${repo.owner}/${repo.name}`;
    button.addEventListener("click", () => {
      for (const other of $("repoList").querySelectorAll("button")) other.disabled = true; // one pick only
      pick(repo);
    });
    const item = document.createElement("li");
    item.append(button);
    return item;
  }));
  $("repoChoices").hidden = false;
}

export const SIGN_IN_FAILED = (err) =>
  err instanceof AuthError ? "GitHub a refusé la connexion : réessaie."
  : err.status === 403 ? "GitHub refuse l'accès : vérifie que Skizz est installé sur ton dépôt de dessins."
  : `Connexion impossible (${err.message}).`;

/** @param {() => Promise<void>} signIn   the whole sign-in, from GitHub's screen to the open drawings */
export function setupSignIn(signIn) {
  $("signInGitHub").addEventListener("click", async () => {
    try {
      await signIn();
    } catch (err) {
      console.error(err);
      showLogin(SIGN_IN_FAILED(err));
    }
  });
}

/**
 * Wires the theme switch and sign-out.
 * @param {object} deps
 * @param {() => void} deps.signOut   forgets the session
 */
export function setupShell({ signOut, engine }) {
  $("logout").addEventListener("click", async () => {
    await engine.flush();
    if (engine.current?.dirty) return showSync("error", "Le dessin ouvert n'est pas enregistré : déconnexion annulée, réessaie dans un instant.");
    signOut();
    location.hash = "";
    location.reload();
  });

  $("toggleTheme").addEventListener("click", () => {
    saveAndApplyTheme(theme === "dark" ? "light" : "dark");
    $("accountMenu").hidePopover();
  });
}
