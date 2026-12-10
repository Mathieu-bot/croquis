// Composition root: builds the adapters, hands them to the app modules, wires the screens, and starts.
import { $ } from "./ui/dom.js";
import { AuthError } from "./ports/storage.js";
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
  showSignInStep, showRepoChoices, setupSignIn, setupShell, SIGN_IN_FAILED,
} from "./ui/shell.js";
import { setupDialog } from "./ui/dialog.js";
import { setupHome, renderHome } from "./ui/home.js";
import { setupEditorChrome, showDrawingTitle, resetTitle, showSaveTime } from "./ui/editor-chrome.js";
import { hashPath, replaceAddress, restoreAddress, clearAddress } from "./ui/address.js";

saveAndApplyTheme(currentTheme());
const session = createGitHubSession();
const request = createGitHubApi(() => session.accessToken());
const REPO_STORE = "skizz-drawings-repo";
const EDITOR_UNAVAILABLE = new Error("Impossible de charger l'éditeur : esm.sh ne répond pas. Vérifie ta connexion, puis recharge la page.");

// Everything the sign-in button needs is declared here, before the page starts: it can be clicked
// while the editor is still loading.
function failSignIn(err) {
  console.error(err);
  if (err === EDITOR_UNAVAILABLE) showLoading(err.message);
  else showLogin(SIGN_IN_FAILED(err));
}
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

// A returning user: opens the repository of last time directly, without looking for it again on
// GitHub. Only if it is gone, or Skizz lost access to it, does the search start over.
async function reopenDrawings() {
  const remembered = localStorage.getItem(REPO_STORE);
  if (remembered) {
    showLoading("Ouverture de tes dessins…");
    const [owner, name] = remembered.split("/");
    try {
      return await connect({ owner, name });
    } catch (err) {
      if (err.status !== 403 && err.status !== 404) throw err;
      localStorage.removeItem(REPO_STORE);
    }
  }
  await openDrawingsRepo({ quiet: true });
}

// Once signed in: finds the drawings repository (Skizz creates it if needed) and opens it. `quiet`
// is for a returning user at start-up: the plain loading screen, which names what it opens only
// once there is a repository to open.
async function openDrawingsRepo({ quiet = false } = {}) {
  if (!quiet) showSignInStep("repo");
  const found = await findDrawingsRepo(request, localStorage.getItem(REPO_STORE));
  if (found.needsInstall) {
    localStorage.removeItem(REPO_STORE); // the next click goes to GitHub's install screen
    return showLogin(quiet ? "" : "Skizz n'est installé sur aucun dépôt où ranger tes dessins : continue avec GitHub pour l'installer.");
  }
  if (quiet) showLoading("Ouverture de tes dessins…");
  if (found.choices) return showRepoChoices(found.choices, (repo) => connect(repo).catch(failSignIn));
  if (!quiet) showSignInStep("open");
  await connect(found.repo);
}


// 1. A return from GitHub comes first. In the GitHub window, the code goes back to the page that
//    asked for it and the window closes, without ever loading the editor.
let back = "none";
try {
  back = await session.receiveCallback();
} catch (err) {
  back = "refused";
  failSignIn(err);
}
if (back === "handed-off") {
  showLoading("Connecté : tu peux fermer cette fenêtre."); // only seen if the browser keeps it open
  await new Promise(() => {}); // start nothing else in this window
}

// 2. The app. The editor loads in the background: nothing waits for it but opening a drawing and
//    its previews, so the welcome screen and the drawings list show as soon as they are known.
const editorLibraries = loadEditorLibraries().catch((err) => {
  console.error(err);
  throw EDITOR_UNAVAILABLE;
});
editorLibraries.catch(() => {}); // reported where a drawing or a preview needs the editor

// The GitHub storage is created at sign-in; everything else keeps this stable handle to it,
// so a new sign-in (after an ended session) keeps the open drawing and its unsaved edits.
let github = null;
const storage = Object.fromEntries(["list", "lastModified", "read", "write", "apply"].map((op) => [op, (...args) => github[op](...args)]));

const editor = createEditor({
  libraries: editorLibraries,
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

const DATES_STORE = "skizz-commit-dates";
const workspace = createWorkspace({
  storage,
  engine,
  editor,
  savedDates: JSON.parse(localStorage.getItem(DATES_STORE) || "[]"),
  saveDates: (dates) => localStorage.setItem(DATES_STORE, JSON.stringify(dates)),
});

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

setupShell({
  signOut() {
    session.signOut();
    localStorage.removeItem(DATES_STORE); // drawing names stay on this computer only while signed in
  },
  engine,
});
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

// 3. The right screen at once. A returning user goes straight to the repository opened last time.
setupSignIn(signIn);
if (back === "signed-in") openDrawingsRepo().catch(failSignIn); // came back from GitHub in this tab
else if (session.signedIn) reopenDrawings().catch((err) => (err instanceof AuthError ? showLogin() : failSignIn(err))); // an ended session: just sign in again
else if (back === "none") showLogin();
