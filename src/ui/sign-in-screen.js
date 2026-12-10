// The welcome screen and sign-in: the GitHub button, the steps in progress, and the repository choice.
import { $ } from "./dom.js";
import { AuthError } from "../ports/storage.js";
import { showView } from "./screens.js";

export function showLogin(message = "") {
  showView("login");
  showLoginStatus("");
  $("signInSteps").hidden = true;
  $("repoChoices").hidden = true;
  $("signInGitHub").hidden = false;
  $("loginError").textContent = message;
}

const SIGN_IN_STEPS = ["github", "repo", "open"];

const INSTALL_HINT = "Termine dans la fenêtre GitHub. Choisis « All repositories » pour que Skizz crée ton dépôt de dessins, ou seulement ton dépôt existant.";

/** The welcome screen; `reason` says why sign-in stopped there. */
export const showWelcome = (reason) => showLogin(reason === "needs-install" ? "Il reste à installer Skizz sur GitHub : continue avec GitHub." : "");

/**
 * Shows sign-in as a list of steps in place of the button, `step` being the one in progress.
 * @param {"github" | "repo" | "open"} step
 * @param {{ install: boolean, reopen: () => void }} [help]   during the GitHub step: what to do in its
 *   window, and a link to open it again
 */
export function showSignInStep(step, help) {
  const hint = help ? (help.install ? INSTALL_HINT : "Termine dans la fenêtre GitHub.") : "";
  const actions = help ? [{ label: "Rouvrir la fenêtre GitHub", run: help.reopen }] : [];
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
