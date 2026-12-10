// Composition root: builds the adapters, hands them to the app modules, wires the screens, and starts.
import { $ } from "./ui/dom.js";
import { AuthError } from "./ports/storage.js";
import { systemClock } from "./ports/clock.js";
import { createGitHubStorage } from "./adapters/github-storage.js";
import { loadEditorLibraries, createEditor } from "./adapters/editor.js";
import { createSyncEngine } from "./app/sync-engine.js";
import { createWorkspace } from "./app/workspace.js";
import { createNavigation } from "./app/navigation.js";
import {
  currentTheme, showView, showLoading, saveAndApplyTheme, showSync, showErrorOrLogin, showLogin, showAccount,
  savedLogin, setupShell, TOKEN_EXPIRED,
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

// The GitHub storage is created at sign-in; everything else keeps this stable handle to it,
// so a new sign-in (after an expired token) keeps the open drawing and its unsaved edits.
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

async function connect(config) {
  github = createGitHubStorage(config);
  await workspace.fetchListing();
  showAccount(config.owner);
  showSync("saved");
  await followHash();
  if (engine.current?.dirty) engine.flush(); // edits left unsaved by an expired token go out with the new one
}

setupShell({ connect, engine });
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
const login = savedLogin();
if (login) connect(login).catch((err) => showLogin(err instanceof AuthError ? TOKEN_EXPIRED : `Connexion impossible (${err.message}).`));
else showLogin();
