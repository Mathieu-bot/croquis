// Composition root: builds the adapters, hands them to the app modules, wires the screens, and starts.
import { $ } from "./ui/dom.js";
import { systemClock } from "./ports/clock.js";
import { createGitHubStorage } from "./adapters/github-storage.js";
import { createGitHubApi } from "./adapters/github-api.js";
import { createGitHubSession } from "./adapters/github-session.js";
import { findDrawingsRepo } from "./adapters/github-setup.js";
import { loadEditorLibraries, createEditor } from "./adapters/editor.js";
import { createSyncEngine } from "./app/sync-engine.js";
import { createWorkspace } from "./app/workspace.js";
import { createNavigation } from "./app/navigation.js";
import {
  currentTheme, showView, showLoading, saveAndApplyTheme, showSync, showErrorOrLogin, showLogin, showAccount,
  showSignInStep, showRepoChoices, setupShell, SIGN_IN_FAILED,
} from "./ui/shell.js";
import { setupDialog } from "./ui/dialog.js";
import { setupHome, renderHome } from "./ui/home.js";
import { setupEditorChrome, showDrawingTitle, resetTitle, showSaveTime } from "./ui/editor-chrome.js";
import { hashPath, replaceAddress, restoreAddress, clearAddress } from "./ui/address.js";

let libraries;
try {
  libraries = await loadEditorLibraries();
} catch (err) {
  showLoading("Impossible de charger l'éditeur : esm.sh ne répond pas. Vérifie ta connexion, puis recharge la page.");
  throw err;
}
showLoading("Connexion à GitHub…");

const session = createGitHubSession();
const request = createGitHubApi(() => session.accessToken());
const REPO_STORE = "skizz-drawings-repo";

// The GitHub storage is created at sign-in; everything else keeps this stable handle to it,
// so a new sign-in (after an ended session) keeps the open drawing and its unsaved edits.
let github = null;
const storage = Object.fromEntries(["list", "lastModified", "read", "write", "apply"].map((op) => [op, (...args) => github[op](...args)]));

const editor = createEditor({
  libraries,
  container: $("editor"),
  getTheme: currentTheme,
  onThemeChange: saveAndApplyTheme,
  onSceneChange: (fingerprint) => engine.noteChange(fingerprint),
});

const engine = createSyncEngine({
  storage,
  clock: systemClock,
  editor,
  onStatus: showSync,
  onSaved: (path, sha, date) => {
    workspace.recordModified(path, sha, date);
    showSaveTime(date);
  },
  onRetarget: (path) => {
    showDrawingTitle(path);
    replaceAddress(path);
  },
  onError: showErrorOrLogin,
});

const workspace = createWorkspace({ storage, engine, editor });

function showHome() {
  resetTitle();
  showView("home");
  renderHome();
}

const navigation = createNavigation({
  storage,
  engine,
  workspace,
  editor,
  screen: {
    showHome,
    showOpenedDrawing(path) {
      showView("editorView");
      showDrawingTitle(path);
      showSync("saved");
    },
    showEditorAgain: () => showView("editorView"),
  },
});

async function followHash() {
  try {
    await navigation.follow(hashPath);
  } catch (err) {
    if (engine.current) restoreAddress(engine.current.path); // stay on the unsaved drawing
    else {
      clearAddress();
      showHome();
    }
    showErrorOrLogin(err);
  }
}

async function connect(repo) {
  github = createGitHubStorage({ owner: repo.owner, repo: repo.name, request });
  await workspace.fetchListing();
  localStorage.setItem(REPO_STORE, `${repo.owner}/${repo.name}`);
  showAccount(repo.owner);
  showSync("saved");
  await followHash();
  if (engine.current?.dirty) engine.flush(); // edits left unsaved by an expired token go out with the new one
}

const failSignIn = (err) => {
  console.error(err);
  showLogin(SIGN_IN_FAILED(err));
};
const restart = (label, options) => ({ label, run: () => signIn(options).catch(failSignIn) });
const INSTALL_HINT = "Dans la fenêtre GitHub, choisis « All repositories » pour que Skizz crée lui-même ton dépôt de dessins, ou seulement ton dépôt de dessins s'il existe déjà, puis valide.";

// The whole sign-in, from the click. A browser that never opened drawings starts with GitHub's
// "Install & Authorize" screen, which does both in one; a returning one only authorizes, which
// GitHub usually passes through without a screen.
async function signIn({ install = !localStorage.getItem(REPO_STORE) } = {}) {
  showSignInStep("github", install ? INSTALL_HINT : "Continue dans la fenêtre GitHub qui vient de s'ouvrir.", [
    restart("Rouvrir la fenêtre GitHub", { install }),
    ...(install ? [restart("Skizz est déjà installé ?", { install: false })] : []),
  ]);
  await session.signIn({ install });
  await openDrawingsRepo();
}

// Once signed in: finds the drawings repository and opens it. The first time, the same GitHub window
// goes on to install Skizz, which then creates the repository by itself. `quiet` is for a returning
// user at start-up: the loading screen stays, and the welcome screen comes back only if Skizz must
// still be installed.
async function openDrawingsRepo({ quiet = false } = {}) {
  if (!quiet) showSignInStep("repo");
  let found = await findDrawingsRepo(request, localStorage.getItem(REPO_STORE));
  if (found.needsInstall) {
    if (quiet) return showLogin();
    showSignInStep("github", INSTALL_HINT, [restart("Rouvrir la fenêtre GitHub", { install: true })]);
    await session.continueWithInstall();
    showSignInStep("repo");
    found = await findDrawingsRepo(request, localStorage.getItem(REPO_STORE));
  }
  session.closeSignInWindow();
  if (found.choices) return showRepoChoices(found.choices, (repo) => connect(repo).catch(failSignIn));
  if (!found.repo) return showLogin("Skizz n'a accès à aucun dépôt où ranger tes dessins. Reconnecte-toi et installe-le sur « All repositories » ou sur ton dépôt de dessins.");
  if (quiet) showLoading("Ouverture de tes dessins…");
  else showSignInStep("open");
  await connect(found.repo);
}

setupShell({ signIn, signOut: () => session.signOut(), engine });
setupDialog({ workspace, engine, onChanged: renderHome });
setupHome({ workspace, renderPreview: async (sha) => editor.renderPreview(await storage.read(sha)) });
setupEditorChrome({ engine });

window.addEventListener("hashchange", () => github && followHash());

window.addEventListener("beforeunload", (e) => {
  if (engine.hasPendingWork) {
    engine.flush();
    e.preventDefault();
  }
});

// Mobile browsers often skip beforeunload: save as soon as the tab is hidden.
document.addEventListener("visibilitychange", () => document.hidden && engine.hasUnsavedEdit && engine.flush());

saveAndApplyTheme(currentTheme());
try {
  const back = await session.receiveCallback();
  if (back === "handed-off") showLoading("C'est bon : Skizz continue dans l'autre fenêtre.");
  else if (back === "signed-in") await openDrawingsRepo(); // came back from GitHub in this tab
  else if (session.signedIn) await openDrawingsRepo({ quiet: true });
  else showLogin();
} catch (err) {
  failSignIn(err);
}
