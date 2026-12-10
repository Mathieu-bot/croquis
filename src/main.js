// Composition root: builds the adapters, hands them to the app modules, wires the screens, and starts.
import { $ } from "./ui/dom.js";
import { systemClock } from "./ports/clock.js";
import { createGitHubStorage } from "./adapters/github-storage.js";
import { createGitHubApi } from "./adapters/github-api.js";
import { createGitHubSession } from "./adapters/github-session.js";
import { findDrawingsRepo, NEW_REPO_NAME } from "./adapters/github-setup.js";
import { loadEditorLibraries, createEditor } from "./adapters/editor.js";
import { createSyncEngine } from "./app/sync-engine.js";
import { createWorkspace } from "./app/workspace.js";
import { createNavigation } from "./app/navigation.js";
import {
  currentTheme, showView, showLoading, saveAndApplyTheme, showSync, showErrorOrLogin, showLogin, showAccount,
  showLoginStatus, showRepoChoices, setupShell, SIGN_IN_FAILED,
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

// Skizz must be installed on the drawings repository before it can open it; the next click installs.
let installNext = false;

// After GitHub sign-in: finds (or creates) the drawings repository and opens it.
async function openDrawingsRepo() {
  showLoginStatus("Préparation de ton dépôt de dessins…");
  const found = await findDrawingsRepo(request, localStorage.getItem(REPO_STORE));
  installNext = Boolean(found.needsInstall);
  if (found.repo) return connect(found.repo);
  if (found.choices) {
    return showRepoChoices(found.choices, (repo) => connect(repo).catch((err) => showLogin(SIGN_IN_FAILED(err))));
  }
  showLogin(found.created
    ? `Dernière étape : installe Skizz sur le dépôt privé « ${NEW_REPO_NAME} » qui vient d'être créé pour tes dessins.`
    : "Dernière étape : installe Skizz sur le dépôt privé où ranger tes dessins.");
}

async function signIn() {
  await session.signIn({ install: installNext });
  await openDrawingsRepo();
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
  if ((await session.receiveCallback()) === "handed-off") {
    showLoading("Connecté : tu peux fermer cette fenêtre.");
    window.close();
  } else if (session.signedIn) {
    await openDrawingsRepo();
  } else {
    showLogin();
  }
} catch (err) {
  console.error(err);
  showLogin(SIGN_IN_FAILED(err));
}
