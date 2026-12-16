// Composition root: builds the adapters, hands them to the app modules, wires the screens, and starts.
import { $, setupDialogs } from "./ui/dom.js";
import { UserError } from "./domain/errors.js";
import { t, translatePage, initLanguage, languageAmong, uiLanguage } from "./ui/i18n.js";
import { systemClock } from "./ports/clock.js";
import { createGitHubStorage } from "./adapters/github-storage.js";
import { createGitHubApi } from "./adapters/github-api.js";
import { createGitHubSession } from "./adapters/github-session.js";
import { createUsageStats } from "./adapters/usage-stats.js";
import { startWebAnalytics } from "./adapters/web-analytics.js";
import { createSocketLive } from "./adapters/live-socket.js";
import { createLiveSession } from "./app/live.js";
import { createLivePresentation } from "./app/live-presentation.js";
import { createLivePresentationControls } from "./ui/live-presentation.js";
import { createCall } from "./app/call.js";
import { browserMedia, newPeer, fetchIceServers } from "./adapters/webrtc.js";
import { createMeter } from "./adapters/meter.js";
import { createCallBar } from "./ui/call.js";
import { createChime } from "./adapters/chime.js";
import { createLivePanel, joinLive, showLiveEnd, showLiveState } from "./ui/live.js";
import { askName, guestName } from "./ui/guest.js";
import { findDrawingsRepo } from "./adapters/github-setup.js";
import { createPreviewCache } from "./adapters/preview-cache.js";
import { createIndexedDbDrafts } from "./adapters/indexeddb-drafts.js";
import { recoverDrafts } from "./app/recover-drafts.js";
import { loadEditorLibraries, createEditor } from "./adapters/editor.js";
import { createSyncEngine } from "./app/sync-engine.js";
import { createLibrary, createVisitorLibrary } from "./app/library.js";
import { createPrefs } from "./app/prefs.js";
import { createQuickOpen } from "./ui/quick-open.js";
import { createOfflineStorage } from "./app/offline-storage.js";
import { createContentSearch } from "./app/content-search.js";
import { createCacheStore, clearCacheStores } from "./adapters/cache-store.js";
import { installOffline } from "./ui/install-offline.js";
import { createWorkspace } from "./app/workspace.js";
import { createNavigation } from "./app/navigation.js";
import { createSignIn, LISTING_STORE, REPO_STORE } from "./app/sign-in.js";
import { showView, showLoading } from "./ui/screens.js";
import { currentTheme, saveAndApplyTheme, showSync, showErrorOrLogin, showAccount, setupShell, showLanguages } from "./ui/shell.js";
import { showLogin, showWelcome, showSignInStep, showRepoChoices, setupSignIn, SIGN_IN_FAILED } from "./ui/sign-in-screen.js";
import { createDialog } from "./ui/dialog.js";
import { createHistory } from "./ui/history.js";
import { createTrash } from "./ui/trash.js";
import { createHome } from "./ui/home.js";
import { setupEditorChrome, showDrawingTitle, resetTitle, showSaveTime } from "./ui/editor-chrome.js";
import { hashPath, navigateToDrawing, replaceAddress, restoreAddress, clearAddress, takeLibraryLink } from "./ui/address.js";
import { downloadLibrary } from "./adapters/library-catalog.js";
import { createCipher } from "./adapters/crypto.js";
import { createServerClient } from "./adapters/server-client.js";
import { createSpaceRecords } from "./app/space-records.js";
import { createSharing } from "./app/sharing.js";
import { createSharedFolders } from "./app/shared-folders.js";
import { createMembers } from "./ui/members.js";
import { createInvitations } from "./ui/invitations.js";
import { createShare, copyButton } from "./ui/share.js";
import { createAiDialog, AI_STORE, purgeStoredKey } from "./ui/ai.js";
import { askAi, webPrompt, readAnswer, PROVIDERS } from "./adapters/ai.js";
import { mountSelect } from "./ui/select.js";
import { createComments } from "./app/comments.js";
import { createCommentsPanel } from "./ui/comments.js";
import { createPresentation } from "./app/presentation.js";
import { createRemote } from "./app/remote.js";
import { qrCode } from "./adapters/qr.js";
import { showRemote } from "./ui/remote.js";
import { createPresentationPanel } from "./ui/presentation.js";
import { openVisit } from "./ui/visitor.js";
import { viewLink, liveLink, remoteLink } from "./ui/address.js";

initLanguage(localStorage, navigator.languages);
purgeStoredKey(); // a key an older version kept on this device goes at once, even before the dialog opens
translatePage(); // before any screen shows
saveAndApplyTheme(currentTheme());
setupDialogs();
const session = createGitHubSession();
const request = createGitHubApi(() => session.accessToken());
const DATES_STORE = "skizz-commit-dates";
const BASE_STORE = "skizz-sync:"; // the last common state of each shared space
const REFRESH_EVERY = 30_000;
const EDITOR_UNAVAILABLE = new UserError("error.editorUnavailable");

// A failed sign-in, from the return from GitHub on: back to the welcome screen with the reason.
function failSignIn(err) {
  console.error(err);
  if (err === EDITOR_UNAVAILABLE) showLoading(t(err.key));
  else showLogin(SIGN_IN_FAILED(err));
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
if (back === "handed-off" || back === "redirected") {
  showLoading(t(back === "redirected" ? "login.stepGitHub" : "login.handedOff")); // only seen if the browser keeps it open
  await new Promise(() => {}); // start nothing else in this window
}

// 2. The app. The editor loads in the background: nothing waits for it but opening a drawing and
//    its previews, so the welcome screen and the drawings list show as soon as they are known.
const editorLibraries = loadEditorLibraries().catch((err) => {
  console.error(err);
  throw EDITOR_UNAVAILABLE;
});
installOffline(editorLibraries);
// A failure is reported where a drawing or a preview needs the editor; the menu keeps French and English.
editorLibraries.then(({ languages }) => showLanguages(languages), () => {});

// The GitHub storage is created at sign-in; everything else keeps this stable handle to it,
// so a new sign-in (after an ended session) keeps the open drawing and its unsaved edits.
let github = null;
const storage = Object.fromEntries(["list", "lastModified", "read", "write", "apply", "history", "readAt", "deletions", "filesAt", "resolve"].map((op) => [op, (...args) => github[op](...args)]));

// Page views counted by Cloudflare, without a cookie, unless the browser asks not to be tracked (TRUST.md).
startWebAnalytics({ doNotTrack: navigator.doNotTrack === "1" || navigator.globalPrivacyControl === true });

// Anonymous statistics (TRUST.md): counted for the creator, off with Do Not Track or the editor's menu.
const usage = createUsageStats({
  fetchFn: (...args) => fetch(...args),
  store: localStorage,
  getTicket: () => session.ticket().catch(() => null),
  now: () => Date.now(),
  env: {
    doNotTrack: navigator.doNotTrack === "1" || navigator.globalPrivacyControl === true,
    online: () => navigator.onLine,
    coarse: matchMedia("(pointer: coarse)").matches,
    shortSide: Math.min(screen.width, screen.height),
    installed: matchMedia("(display-mode: standalone)").matches,
    lang: () => uiLanguage(),
  },
});
// Counts a feature each time one of these calls succeeds.
function counted(target, method, feature) {
  const call = target[method];
  target[method] = async (...args) => {
    const result = await call(...args);
    try {
      usage.note(typeof feature === "function" ? feature(...args) : feature);
    } catch (err) {
      console.error(err); // counting never fails what already succeeded
    }
    return result;
  };
}

// Drawing together, hidden until a relay is deployed. `liveSession` is the one of the editor on screen.
const relaySocket = createSocketLive();
let liveSession = null;
let livePresentation = null;
let liveControls = null;
const liveButton = (open) => (relaySocket.available ? { active: () => Boolean(liveSession?.active), open, pointer: (p) => liveSession?.pointer(p), follow: (p) => liveSession?.follow(p) } : undefined);

// The comments page of the side panel, once the open drawing takes comments (`panel` is looked up late: it is made after the editor).
const BUBBLE = "M21 12a8 8 0 0 1-8 8H4l2-3a8 8 0 1 1 15-5z";
const SCREEN = "M3 5h18v11H3zM8 20h8M12 16v4";
const sideTabs = (panel, slides) => [
  { id: "comments", label: () => t("comments.title"), icon: BUBBLE, node: $("commentsBody"), shown: () => Boolean(panel()?.available()), opened: () => panel()?.refresh() },
  { id: "presentation", label: () => t("slides.title"), icon: SCREEN, node: $("presentBody"), shown: () => Boolean(slides()), opened: () => slides()?.refresh() }, // visitors have no presentation
];

let slidesPanel = null;
let aiDialog = null; // made once the editor exists
const editor = createEditor({
  tabs: sideTabs(() => comments, () => slidesPanel),
  live: liveButton(() => engine.current && share.open(engine.current.path)),
  libraries: editorLibraries,
  container: $("editor"),
  getLanguage: languageAmong,
  getTheme: currentTheme,
  onThemeChange: saveAndApplyTheme,
  onSceneChange: (fingerprint) => {
    engine.noteChange(fingerprint);
    liveSession?.changed();
  },
  library: { load: () => library.load(), changed: (items) => library.changed(items) },
  share: { label: () => t("share.button"), open: () => engine.current && share.open(engine.current.path) },
  ai: { label: () => t("ai.menu"), open: () => aiDialog.open() },
  welcome: { heading: () => t("welcome.heading") },
  language: {
    label: () => t("menu.language"),
    current: languageAmong,
    select: (code) => shell.setLanguage(code),
    mount: (box, languages) => mountSelect(box, { label: t("menu.language"), choices: languages.map(({ code, label }) => ({ value: code, label })), value: languageAmong(languages.map((l) => l.code)), onChange: (code) => shell.setLanguage(code) }),
  },
});

// A drawing saved without a network is on this device only: say so instead of "Synced".
function showStatus(state, key) {
  showSync(state, state === "saved" && engine.current?.sha?.startsWith("local:") ? "sync.device" : key);
}

const drafts = createIndexedDbDrafts({ repo: () => openRepo });

const engine = createSyncEngine({
  drafts,
  storage,
  clock: systemClock,
  editor,
  onStatus: showStatus,
  onSaved: (path, sha, date) => {
    workspace.recordModified(path, sha, date);
    showSaveTime(date);
    sharing.saved(path);
    folders.saved(path);
  },
  onRetarget: (path) => {
    showDrawingTitle(path);
    replaceAddress(path);
  },
  onError: showErrorOrLogin,
});

const library = createLibrary({ storage, engine, onError: showErrorOrLogin });
const prefs = createPrefs({ storage, engine, onError: showErrorOrLogin });
let presentOnOpen = null; // a drawing opened from its card to be presented at once

const cipher = createCipher();
// Voice and screen on top of the live room; the bar shows only while a session runs.
let callBar = null;
const call = createCall({ live: relaySocket, cipher, media: browserMedia, meter: createMeter(), newPeer, iceServers: fetchIceServers, onChange: (view) => callBar?.setView(view) });
callBar = createCallBar({ call, chime: createChime(), store: localStorage, session: { get active() { return Boolean(liveSession?.active); }, get room() { return liveSession?.room; } } });
setInterval(() => callBar.sync(), 1000); // a session ends in many places (stop, closed, leaving the drawing): the call follows
const spaces = createServerClient({ getTicket: () => session.ticket() });
const shared = {
  storage,
  engine,
  spaces,
  cipher,
  records: createSpaceRecords({ storage }),
  bases: {
    load: (id) => JSON.parse(localStorage.getItem(BASE_STORE + id) || "{}"),
    save: (id, base) => localStorage.setItem(BASE_STORE + id, JSON.stringify(base)),
    drop: (id) => localStorage.removeItem(BASE_STORE + id),
  },
  onPulled: showPulled,
  onError: showShareError,
};
const sharing = createSharing(shared);
const folders = createSharedFolders(shared);
const refreshShares = (all) => Promise.all([sharing.refresh({ all }), folders.refresh()]).catch(showShareError);

const invitations = createInvitations({
  store: sessionStorage,
  signedIn: () => Boolean(github),
  askJoin: (name, join) => dialog.askJoin(name, join),
  async join(link) {
    const path = await folders.join(link);
    await workspace.fetchListing();
    workspace.selectFolder(path);
  },
});
invitations.keepFromAddress();

// A guest changed a shared drawing: the home screen shows it, and the open drawing reloads unless edited.
async function showPulled(paths) {
  const open = engine.current;
  if (open && paths.includes(open.path) && !engine.hasUnsavedEdit) {
    slidesPanel.leave();
    engine.close();
    editor.unmount();
    followHash();
  } else if (!open) {
    await engine.exclusive(() => workspace.fetchListing()).catch(showShareError);
    home.render();
  }
}

// Sharing never gets in the way of saving: offline it waits, and anything else is only said.
function showShareError(err) {
  if (err.key === "error.offline" || err.key === "error.serverOffline") return console.error(err);
  showErrorOrLogin(err);
}

let openRepo = null; // "owner/name" of the repository in use
let contentSearch = null;
const searchDrawings = (drawings, query) => contentSearch.search(drawings, query);
let libraryLink = takeLibraryLink(); // a library picked in the catalog, added once the repository is known

async function addLinkedLibrary() {
  const url = libraryLink;
  if (!url || !github) return;
  libraryLink = null;
  try {
    editor.setLibrary(await library.add(await editor.parseLibrary(await downloadLibrary(url))));
    showSync("saved", "library.added");
  } catch (err) {
    showErrorOrLogin(err);
  }
}
const workspace = createWorkspace({
  storage,
  engine,
  editor,
  savedDates: JSON.parse(localStorage.getItem(DATES_STORE) || "[]"),
  onRestored: async (paths) => {
    await sharing.restored(paths).catch(showShareError);
    paths.forEach((path) => folders.saved(path));
  },
  onMoved: (from, to) => sharing.moved(from, to).then(() => folders.moved(from, to)).catch(showShareError),
  onDeleted: (path) => sharing.deleted(path).then(() => folders.deleted(path)).catch(showShareError),
  saveDates: (dates) => localStorage.setItem(DATES_STORE, JSON.stringify(dates)),
  saveListing(listing) {
    github.keepAll(listing.entries); // in the background, for offline
    try {
      localStorage.setItem(LISTING_STORE, JSON.stringify({ repo: openRepo, ...listing }));
    } catch {
      // shortcut: a listing over the browser's storage quota (~5 MB, tens of thousands of files) is not kept, and such a repository opens without the instant home; use IndexedDB if one ever matters.
      localStorage.removeItem(LISTING_STORE);
    }
  },
});
const previews = createPreviewCache();

let visitorPanel = null; // the comments of a share link
let visitorSlides = null; // the read-only slides of a share link
const visit = viewLink(); // opened through a share link: only that drawing, with no account
const remoteInvite = relaySocket.available ? remoteLink() : null; // opened as a presentation remote: a phone's screen, no account
const liveInvite = relaySocket.available ? liveLink() : null; // opened to draw together: the room's drawing, with no account
aiDialog = createAiDialog({ providers: Object.entries(PROVIDERS).map(([id, p]) => ({ id, name: p.name, model: p.model })), ask: askAi, webPrompt, readAnswer, editor });
const phoneRemote = createRemote({ live: relaySocket, cipher });
const presentation = createPresentation({ editor });
slidesPanel = visit || liveInvite || remoteInvite ? null : createPresentationPanel({
  presentation,
  onSlide: (n) => { liveControls?.stop(); liveSession?.slide(n); },
  laser: () => liveControls?.active,
  onStop: () => { liveControls?.stop(); liveSession?.slide(null); },
  editor,
  phone: {
    available: relaySocket.available && !visit && !liveInvite && !remoteInvite,
    open: async () => ({ ...(await spaces.openRoom()), key: cipher.newKey() }),
    host: (options) => phoneRemote.host(options),
    address: (link) => `${location.origin}/#remote=${link.room},${link.token},${link.key}`,
    qr: qrCode,
    copy: copyButton,
  },
});
// One panel per page: the visitor makes its own, on the same buttons.
// This one shows only links this account created (app/sharing.js), so signed in it may delete; the server checks again.
const commentThreads = createComments({ spaces, cipher });
counted(commentThreads, "add", "comment");
const comments = visit || liveInvite ? null : createCommentsPanel({ comments: commentThreads, editor, signedIn: () => session.signedIn, owns: true, me: () => openRepo?.split("/")[0] ?? "" });
const showComments = (path) => sharing.load().then(() => engine.current?.path === path && comments.show(sharing.commentSpaces(path), { startNotes: () => sharing.startNotes(path) })).catch(showShareError);

// A visitor's own shapes, from the drawings repository this device already knows: a link never opens or creates one.
function personalLibrary() {
  const remembered = localStorage.getItem(REPO_STORE);
  const [owner, name] = remembered?.split("/") ?? [];
  return createVisitorLibrary({
    signedIn: session.signedIn,
    remembered,
    storage: owner && name ? createGitHubStorage({ owner, repo: name, request }) : undefined,
    onError: (err) => console.error(err),
  });
}

function showHome() {
  slidesPanel.leave();
  livePanel?.leave();
  comments?.hide();
  resetTitle();
  showView("home");
  home.render();
  home.countComments();
}

const navigation = createNavigation({
  storage,
  engine,
  workspace,
  editor,
  screen: {
    showHome,
    showPending: showOpening,
    showLeaving: showHome, // the drawing stays open out of sight until it is saved
    showOpening,
    showOpenedDrawing(path) {
      showEditorReady();
      showDrawingTitle(path);
      showStatus("saved");
      usage.note("open_drawing");
      showComments(path);
      if (presentOnOpen === path) {
        presentOnOpen = null;
        presentWhenReady(path);
      }
    },
    showEditorAgain: showEditorReady,
  },
});

// The editor takes a moment to hold the drawing: the show waits for its slides, and gives up if it was left.
function presentWhenReady(path, tries = 40) {
  if (engine.current?.path === path && !slidesPanel.start(0) && tries) setTimeout(() => presentWhenReady(path, tries - 1), 150);
}

function showOpening(path) {
  slidesPanel.leave();
  livePanel?.leave();
  comments?.hide();
  $("editorView").dataset.opening = "";
  showView("editorView");
  showDrawingTitle(path);
}

function showEditorReady() {
  delete $("editorView").dataset.opening;
  showView("editorView");
}

async function followHash() {
  try {
    await navigation.follow(hashPath);
  } catch (err) {
    if (engine.current) {
      restoreAddress(engine.current.path); // stay on the drawing still open
      showDrawingTitle(engine.current.path);
      showEditorReady();
    } else {
      delete $("editorView").dataset.opening;
      clearAddress();
      showHome();
    }
    showErrorOrLogin(err);
  }
}

function useRepo(repo) {
  openRepo = `${repo.owner}/${repo.name}`;
  const store = createCacheStore(openRepo);
  contentSearch = createContentSearch({ store });
  github = createOfflineStorage({ remote: createGitHubStorage({ owner: repo.owner, repo: repo.name, request }), store });
  library.forget();
  prefs.forget();
  folders.forget();
  showAccount(repo.owner);
  showSync("saved");
  recover(); // queued before any drawing opens, so it opens with its recovered edits
  addLinkedLibrary();
  prefs.load().then(() => !engine.current && home.render());
  refreshShares(true).then(() => { // the shared folders' marks, and the open comments of shared links
    if (engine.current) return;
    home.render();
    home.countComments();
  });
  invitations.offer();
}

// Saves what closed tabs left behind and sends what was written offline, then shows it.
async function recover() {
  try {
    const closed = await engine.exclusive(() => recoverDrafts({ drafts, storage }));
    const offline = await engine.exclusive(() => github.sync());
    if (!closed.saved && !closed.conflicts && !offline.saved && !offline.conflicts) return;
    await engine.exclusive(() => workspace.fetchListing());
    if (closed.conflicts || offline.conflicts) showSync("error", "sync.conflict");
    else showSync("saved");
    if (!engine.current) home.render();
  } catch (err) {
    showErrorOrLogin(err);
  }
}

const signIn = createSignIn({
  session,
  findDrawingsRepo: (remembered) => findDrawingsRepo(request, remembered),
  store: localStorage,
  workspace,
  engine,
  useRepo,
  followAddress: followHash,
  screen: {
    showStep: showSignInStep,
    showChoices: showRepoChoices,
    showWelcome,
    showOpeningDrawings: () => showLoading(t("login.opening")),
    refreshHome: () => home.render(),
    showError: showErrorOrLogin,
    showFailure: failSignIn,
  },
});

const shell = setupShell({
  async signOut() {
    session.signOut();
    // Drawing names and previews stay on this computer only while signed in.
    localStorage.removeItem(LISTING_STORE);
    localStorage.removeItem(AI_STORE); // the AI settings (never a key) go with the session
    localStorage.removeItem(DATES_STORE);
    for (const key of Object.keys(localStorage)) if (key.startsWith(BASE_STORE)) localStorage.removeItem(key);
    await Promise.all([previews.clear(), clearCacheStores()]).catch((err) => console.error(err)); // before the reload
  },
  engine,
  // Edits a closed tab left on this device are saved before signing out, or sign-out is refused.
  async hasDrafts() {
    await recover();
    return (await drafts.orphans().catch(() => [])).length > 0 || (await github.waiting()) > 0;
  },
  onLanguageChange: () => {
    home.render();
    editor.redraw();
  },
});
const dialog = createDialog({
  workspace,
  engine,
  onChanged: () => home.render(),
  // What deleting this does to those it is shared with.
  sharingNote(kind, path) {
    const folder = folders.at(path);
    if (kind === "drawing" && folder) return "dialog.deleteForAll";
    return sharing.isShared(path) || folders.isShared(path) ? "dialog.deleteShared" : null;
  },
});
const members = createMembers({ folders, onChanged: () => home.render() });
function wireLivePresentation(liveEditor) {
  liveControls = createLivePresentationControls({ editor: liveEditor, current: () => presentation.active ? presentation.current() : null, sendLaser: (x, y) => liveSession?.laser(x, y), onFollow: (on) => livePresentation.follow(on) });
  livePresentation = createLivePresentation({ editor: liveEditor, onLaser: liveControls.setLaser, onState: liveControls.setState });
}
liveSession = visit || liveInvite ? null : createLiveSession({ live: relaySocket, cipher, editor, onPresentation: (message) => livePresentation?.receive(message), onState: (state) => showLiveState(state, false), onClosed: (reason) => {
  showLiveEnd(reason);
  editor.redraw();
} });
if (liveSession) wireLivePresentation(editor);
const livePanel = liveSession && createLivePanel({ session: liveSession, openRoom: () => spaces.openRoom(), newKey: () => cipher.newKey(), newSigner: () => cipher.newSigner(), openPath: () => engine.current?.path, commentSpaces: (path) => sharing.commentSpaces(path), newCommentSpace: async (path, rights) => {
  const record = await sharing.create(path, rights);
  showComments(path); // the host's own panel shows the room's thread too
  return record;
}, available: relaySocket.available, onChange: () => {
  editor.redraw();
  if (presentation.active) liveSession?.slide(presentation.position().number - 1); // sharing while presenting starts the guests on the slide on screen
} });
const share = createShare({ sharing, onChanged: (path) => engine.current?.path === path && showComments(path), onOpen: (path) => livePanel?.show(path) });
const history = createHistory({
  workspace,
  engine,
  renderPreview: async (version) => editor.renderPreview(await storage.readAt(version)),
  onChanged: () => home.render(),
});
createTrash({ workspace, engine, onChanged: () => home.render() });
const home = createHome({
  search: searchDrawings,
  openThreads: (path) => commentThreads.openThreads(sharing.commentSpaces(path)),
  workspace,
  dialog,
  prefs,
  async importFiles(files, folder) {
    const problems = [];
    await engine.exclusive(async () => {
      for (const file of files) await workspace.importDrawing(file.name, file.text, folder).catch((err) => problems.push(err));
    });
    home.render();
    if (problems.length) throw problems[0];
  },
  onError: (err) => showErrorOrLogin(err),
  startPresentation(path) {
    presentOnOpen = path;
    navigateToDrawing(path);
  },
  showHistory: history.open,
  showShare: share.open,
  showMembers: members.open,
  isSharedFolder: (path) => folders.at(path)?.path === path,
  async renderPreview(sha) {
    const kept = await previews.get(sha).catch(() => undefined);
    if (kept !== undefined) return kept;
    const svg = await editor.renderPreview(await storage.read(sha));
    previews.put(sha, svg).catch((err) => console.error(err)); // only a later visit is slower without it
    return svg;
  },
  renderPicture: async (sha, kind) => editor.exportPicture(await storage.read(sha), kind),
});
setupEditorChrome({ engine, askRename: dialog.askRename });
const quickOpen = createQuickOpen({
  search: searchDrawings,
  drawings: () => workspace.visibleDrawings(),
  actions: () => [{ label: () => t("home.newDrawing"), run: dialog.askNewDrawing }],
});
document.addEventListener("keydown", (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "p" && !$("home").hidden && !document.querySelector("dialog[open]")) {
    e.preventDefault(); // not the browser's print
    quickOpen.open();
  }
});

window.addEventListener("hashchange", () => {
  if (visit || liveInvite || remoteInvite || viewLink() || liveLink() || remoteLink()) return location.reload();
  invitations.keepFromAddress();
  invitations.offer();
  const url = takeLibraryLink(engine.current?.path);
  if (url) {
    libraryLink = url;
    addLinkedLibrary();
  } else if (github) followHash();
});
window.addEventListener("online", () => {
  if (!github) return;
  recover();
  refreshShares(true);
});
setInterval(() => github && !document.hidden && refreshShares(false), REFRESH_EVERY);
window.addEventListener("pagehide", () => engine.writeDraft());

window.addEventListener("beforeunload", (e) => {
  if (engine.hasPendingWork) {
    engine.flush();
    e.preventDefault();
  }
});

// Mobile browsers often skip beforeunload: save as soon as the tab is hidden.
document.addEventListener("visibilitychange", () => {
  if (!document.hidden || !engine.hasUnsavedEdit) return;
  engine.writeDraft();
  engine.flush();
});

// 3. The right screen at once. A returning user goes straight to the repository opened last time.
if (remoteInvite) {
  showRemote({ link: remoteInvite, remote: createRemote({ live: relaySocket, cipher }) });
} else if (liveInvite) {
  const guestEditor = createEditor({
    libraries: editorLibraries,
    container: $("editor"),
    getLanguage: languageAmong,
    getTheme: currentTheme,
    onThemeChange: saveAndApplyTheme,
    onSceneChange: () => liveSession.changed(),
    library: personalLibrary(),
    tabs: sideTabs(() => visitorPanel, () => null),
      live: liveButton(async () => liveSession.rename(await askName({ title: t("live.title"), canEdit: true }))),
  });
  // The share links of the drawing travel with the room: a guest reads and adds comments where the link allows.
  if (liveInvite.comments?.length) {
    const guestSpaces = createServerClient({ getTicket: () => session.ticket().catch(() => null) });
    let guestLogin = "";
    guestSpaces.me().then(({ login }) => {
      guestLogin = login;
      visitorPanel?.refresh();
    }).catch(() => {});
    const guestComments = createComments({ spaces: guestSpaces, cipher });
    counted(guestComments, "add", "comment");
    visitorPanel = createCommentsPanel({ comments: guestComments, editor: guestEditor, signedIn: () => session.signedIn, me: () => guestLogin || guestName() });
    visitorPanel.show(liveInvite.comments);
  }
  wireLivePresentation(guestEditor);
  liveSession = createLiveSession({ live: relaySocket, cipher, editor: guestEditor, onPresentation: (message) => livePresentation.receive(message), onState: (state) => showLiveState(state, true), onClosed: showLiveEnd });
  joinLive({ link: liveInvite, editor: guestEditor, session: liveSession });
  usage.note("live_join");
} else if (visit) {
  // A visitor who is signed in here comments under their GitHub name.
  const visitorSpaces = createServerClient({ getTicket: () => session.ticket().catch(() => null) });
  // The name the server vouches for, so their own comments, mentions and reactions are known as theirs.
  let visitorLogin = "";
  visitorSpaces.me().then(({ login }) => {
    visitorLogin = login;
    visitorPanel?.refresh();
  }).catch(() => {});
  openVisit({
    link: visit,
    spaces: visitorSpaces,
    signedIn: () => session.signedIn,
    makeComments: (visitorEditor) => {
      const visitorComments = createComments({ spaces: visitorSpaces, cipher });
      counted(visitorComments, "add", "comment");
      return visitorPanel = createCommentsPanel({ comments: visitorComments, editor: visitorEditor, signedIn: () => session.signedIn, me: () => visitorLogin || guestName() });
    },
    cipher,
    clock: systemClock,
    makeEditor: (onSceneChange) => {
      const visitorEditor = createEditor({ tabs: sideTabs(() => visitorPanel, () => visitorSlides), libraries: editorLibraries, library: personalLibrary(), container: $("editor"), getLanguage: languageAmong, getTheme: currentTheme, onThemeChange: saveAndApplyTheme, onSceneChange });
      visitorSlides = createPresentationPanel({ presentation: createPresentation({ editor: visitorEditor }), editor: visitorEditor, readOnly: true });
      return visitorEditor;
    },
  });
} else {
  setupSignIn(() => signIn.signIn());
  signIn.start(back);
}

// 4. Anonymous statistics, once the screen is up: what this visit uses, how long it is seen, then one report.
counted(workspace, "createDrawing", "new_drawing");
counted(workspace, "restoreVersion", "history_restore");
counted(workspace, "restoreDeleted", "trash_restore");
counted(sharing, "create", (path, { mode }) => `share_${mode === "edit" ? "edit" : "view"}`);
counted(folders, "join", "folder_join");
if (livePanel) counted(liveSession, "start", "live_start");
if (visit) usage.note("visit_link");
if (!navigator.onLine) usage.note("offline_open");
if (currentTheme() === "dark") usage.note("theme_dark");
document.addEventListener("visibilitychange", () => (document.hidden ? usage.pause() : usage.resume()));
window.addEventListener("pagehide", () => usage.pause());
window.addEventListener("pageshow", () => usage.resume());
setTimeout(() => usage.send(), 15_000); // time to read the notice and turn it off
