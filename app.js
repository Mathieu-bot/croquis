import {
  isDrawing, isInside, joinPath, folderOf, baseName, drawingName, drawingPath, validName, movePaths, conflictPath,
} from "./src/domain/paths.js";
import { folderColor, listDrawings, listFolders, matchesSearch } from "./src/domain/listing.js";
import { relativeTime, groupByRecency } from "./src/domain/time.js";
import { AuthError, ConflictError } from "./src/ports/storage.js";
import { createGitHubStorage } from "./src/adapters/github-storage.js";

const $ = (id) => document.getElementById(id);

const XV = "0.18.1";
// Fonts and lazy chunks must come from esm.sh: it is the only CDN the CSP allows.
window.EXCALIDRAW_ASSET_PATH = `https://esm.sh/@excalidraw/excalidraw@${XV}/dist/prod/`;
let React, createRoot, Excalidraw, serializeAsJSON, loadFromBlob, exportToSvg;
try {
  React = (await import("https://esm.sh/react@18.3.1")).default;
  ({ createRoot } = await import("https://esm.sh/react-dom@18.3.1/client"));
  ({ Excalidraw, serializeAsJSON, loadFromBlob, exportToSvg } = await import(
    `https://esm.sh/@excalidraw/excalidraw@${XV}?deps=react@18.3.1,react-dom@18.3.1`
  ));
} catch (err) {
  $("loading").textContent = "Impossible de charger l'éditeur : esm.sh ne répond pas. Vérifie ta connexion, puis recharge la page.";
  throw err;
}
$("loading").textContent = "Connexion à GitHub…";

const LOGIN_STORE = "croquis";
const THEME_STORE = "croquis-theme";
const SAVE_DELAY = 2000;
const RETRY_DELAY = 10000;

let gh = null;
let entries = [];
let base = null; // commit + tree the current `entries` were listed from
const commitDates = new Map(); // `${path}\n${sha}` -> Date of the last commit touching that file version
let selectedFolder = ""; // "" = all drawings
let current = null; // the open drawing: { path, sha, json, fingerprint, dirty }
let excalidraw = null; // editor API of the drawing currently mounted
let saveTimer = null;
let queue = Promise.resolve();
let theme = localStorage.getItem(THEME_STORE) === "dark" ? "dark" : "light";
const root = createRoot($("editor"));

// ---------- views, theme, sync state ----------

function showView(name) {
  $("loading").hidden = true;
  for (const menu of document.querySelectorAll(".menu:popover-open")) menu.hidePopover();
  for (const view of ["login", "home", "editorView"]) $(view).hidden = view !== name;
}

function saveAndApplyTheme(next) {
  theme = next;
  localStorage.setItem(THEME_STORE, next);
  document.documentElement.dataset.theme = next;
  $("toggleTheme").textContent = next === "dark" ? "Thème clair" : "Thème sombre";
}

// Shows the save state in the home account card and in the editor island.
function showSync(state, message = "") {
  for (const box of document.querySelectorAll(".sync")) box.dataset.state = state;
  $("homeSync").textContent = message || (state === "saved" ? "Synchronisé · privé" : "Enregistrement…");
  $("editorSync").textContent = message;
}

const TOKEN_EXPIRED = "Ton jeton est invalide ou a expiré : colle un nouveau jeton.";

function describeError(err) {
  if (err.status === 403) return "GitHub refuse l'accès : vérifie que le jeton a le droit Contents en écriture sur ce dépôt.";
  if (err.status === 404) return "Introuvable sur GitHub : recharge la page pour voir la liste à jour.";
  return err.status ? `GitHub a refusé l'opération (code ${err.status}), réessaie.` : err.message;
}

// An expired token swaps the screen for the login form; any other error shows in the sync state.
function showErrorOrLogin(err) {
  if (err instanceof AuthError) return showLogin(TOKEN_EXPIRED);
  console.error(err);
  showSync("error", describeError(err));
}

// ---------- login ----------

function showLogin(message = "") {
  showView("login");
  const saved = JSON.parse(localStorage.getItem(LOGIN_STORE) || "{}");
  $("owner").value = saved.owner || "";
  $("repo").value = saved.repo || "croquis-dessins";
  $("token").value = "";
  $("loginError").textContent = message;
}

async function connect(config) {
  gh = createGitHubStorage(config);
  await fetchListing();
  $("avatar").textContent = config.owner.slice(0, 1).toUpperCase();
  $("accountName").textContent = config.owner;
  showSync("saved");
  await followHash();
  if (current?.dirty) flush(); // edits left unsaved by an expired token go out with the new one
}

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
  await flush();
  if (current?.dirty) return showSync("error", "Le dessin ouvert n'est pas enregistré : déconnexion annulée, réessaie dans un instant.");
  localStorage.removeItem(LOGIN_STORE);
  location.hash = "";
  location.reload();
});

$("toggleTheme").addEventListener("click", () => {
  saveAndApplyTheme(theme === "dark" ? "light" : "dark");
  $("accountMenu").hidePopover();
});

// ---------- repository listing ----------

const dateKey = (path, sha) => `${path}\n${sha}`;

// Replaces the global `entries` and `base` with the repo's current state, and fills in missing commit dates.
async function fetchListing() {
  ({ entries, base } = await gh.list());
  const missing = entries.filter((e) => e.type === "blob" && isDrawing(e.path) && !commitDates.has(dateKey(e.path, e.sha)));
  if (!missing.length) return;
  try {
    const dates = await gh.lastModified(missing.map((e) => e.path));
    for (const e of missing) if (dates.has(e.path)) commitDates.set(dateKey(e.path, e.sha), dates.get(e.path));
  } catch (err) {
    // Dates only sort the grid: a failed date query must never block a save, a move or opening a drawing.
    console.error("Dates de modification indisponibles :", err);
  }
}

function visibleDrawings() {
  const modified = new Map();
  for (const e of entries) if (commitDates.has(dateKey(e.path, e.sha))) modified.set(e.path, commitDates.get(dateKey(e.path, e.sha)));
  return listDrawings(entries, modified);
}

const pathExists = (path) => entries.some((e) => e.path === path);
const countLabel = (n) => `${n} dessin${n > 1 ? "s" : ""}`;

// Every repo operation runs in this one queue: a save landing in the middle of a move
// would rewrite the old path and leave the open drawing with a stale sha.
let pending = 0; // queued or running operations, checked before the page closes
function exclusive(fn) {
  pending++;
  const run = queue.then(fn).finally(() => pending--);
  queue = run.catch(() => {});
  return run;
}

// Only call inside exclusive(). Saves the open drawing first, so the listing has its fresh sha.
async function saveThenFetchListing() {
  clearTimeout(saveTimer);
  saveTimer = null;
  await saveNow();
  // A failed save must block the operation, or leaving the drawing would drop the unsaved edits.
  if (current?.dirty) throw new Error("Le dessin ouvert n'a pas pu être enregistré : réessaie dans un instant.");
  await fetchListing();
}

// ---------- home: sidebar ----------

const FOLDER_ICON = "M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z";
const MORE_ICON = "M5 12h.01M12 12h.01M19 12h.01";

function svgIcon(d, attributes) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  for (const [name, value] of Object.entries(attributes)) svg.setAttribute(name, value);
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", d);
  svg.append(path);
  return svg;
}

function moreButton(label, item) {
  const button = document.createElement("button");
  button.className = "icon-button more";
  button.setAttribute("aria-label", label);
  button.append(svgIcon(MORE_ICON, { fill: "none", stroke: "currentColor", "stroke-width": "2.4", "stroke-linecap": "round" }));
  button.addEventListener("click", () => openItemMenu(button, item));
  return button;
}

function renderSidebar(drawingCount) {
  $("allCount").textContent = drawingCount;
  if (selectedFolder) $("allDrawings").removeAttribute("aria-current");
  else $("allDrawings").setAttribute("aria-current", "page");
  const rows = listFolders(entries).map((folder) => {
    const open = document.createElement("button");
    open.className = "nav-item";
    open.style.paddingLeft = `${10 + folder.depth * 16}px`;
    open.style.setProperty("--folder", folderColor(folder.name));
    if (folder.path === selectedFolder) open.setAttribute("aria-current", "page");
    const label = document.createElement("span");
    label.className = "label";
    label.textContent = folder.name;
    const count = document.createElement("span");
    count.className = "count";
    count.textContent = folder.count;
    open.append(svgIcon(FOLDER_ICON, { class: "folder-icon" }), label, count);
    open.addEventListener("click", () => selectFolder(folder.path));
    const row = document.createElement("li");
    row.className = "folder-row";
    row.append(open, moreButton(`Actions pour le dossier ${folder.name}`, { kind: "folder", path: folder.path }));
    return row;
  });
  $("folders").replaceChildren(...rows);
}

function selectFolder(path) {
  selectedFolder = path;
  renderHome();
}

$("allDrawings").addEventListener("click", () => selectFolder(""));

// ---------- home: drawings grid ----------

function renderHome() {
  thumbnailObserver.disconnect(); // the cards are rebuilt below; drop the ones being replaced
  const drawings = visibleDrawings();
  renderSidebar(drawings.length);
  const query = $("search").value;
  const shown = drawings.filter((d) => (!selectedFolder || isInside(d.folder, selectedFolder)) && matchesSearch(d, query));
  $("viewTitle").textContent = selectedFolder ? baseName(selectedFolder) : "Tous les dessins";
  $("drawingCount").textContent = countLabel(shown.length);
  const now = new Date();
  const groups = groupByRecency(shown, now).map(({ label, drawings: list }) => {
    const heading = document.createElement("h2");
    heading.textContent = label;
    const grid = document.createElement("div");
    grid.className = "grid";
    grid.append(...list.map((d) => drawingCard(d, now)));
    const section = document.createElement("section");
    section.className = "group";
    section.append(heading, grid);
    return section;
  });
  $("drawings").replaceChildren(...(groups.length ? groups : [emptyState(query.trim())]));
}

function emptyState(query) {
  const message = document.createElement("p");
  message.textContent = query ? `Aucun dessin ne correspond à « ${query} ».`
    : selectedFolder ? "Ce dossier est vide." : "Aucun dessin pour l'instant.";
  const box = document.createElement("div");
  box.className = "empty";
  box.append(message);
  if (!query) {
    const create = document.createElement("button");
    create.className = "primary";
    create.textContent = "Nouveau dessin";
    create.addEventListener("click", askNewDrawing);
    box.append(create);
  }
  return box;
}

function drawingCard(drawing, now) {
  const thumb = document.createElement("div");
  thumb.className = "thumb";
  thumb.dataset.sha = drawing.sha;
  thumb.setAttribute("aria-hidden", "true"); // the drawing's own text would garble the card's name
  thumbnailObserver.observe(thumb);
  const name = document.createElement("span");
  name.className = "card-name";
  name.textContent = drawing.name;
  const meta = document.createElement("span");
  meta.className = "card-meta";
  const folder = drawing.folder === selectedFolder ? "" : drawing.folder;
  meta.textContent = [folder, relativeTime(drawing.modified, now)].filter(Boolean).join(" · ");
  const open = document.createElement("button");
  open.className = "open";
  open.append(thumb, name, meta);
  open.addEventListener("click", () => navigateToDrawing(drawing.path));
  const card = document.createElement("article");
  card.className = "card";
  card.append(open, moreButton(`Actions pour ${drawing.name}`, { kind: "drawing", path: drawing.path }));
  return card;
}

$("search").addEventListener("input", renderHome);

document.addEventListener("keydown", (e) => {
  const typing = e.target.closest("input, select, textarea, [contenteditable]");
  if (e.key === "/" && !typing && !$("home").hidden) {
    e.preventDefault();
    $("search").focus();
  }
});

// ---------- thumbnails ----------

const thumbnails = new Map(); // blob sha -> Promise<SVGSVGElement | null>; a blob never changes, so neither does its preview

async function renderThumbnail(sha) {
  const scene = await loadFromBlob(new Blob([await gh.read(sha)], { type: "application/json" }), null, null);
  const elements = scene.elements.filter((el) => !el.isDeleted);
  if (!elements.length) return null;
  return exportToSvg({
    elements,
    appState: { ...scene.appState, exportBackground: false },
    files: scene.files,
    exportPadding: 8,
    skipInliningFonts: true, // the page already loads Excalidraw's fonts
  });
}

function fillThumbnail(box) {
  const sha = box.dataset.sha;
  if (!thumbnails.has(sha)) thumbnails.set(sha, renderThumbnail(sha));
  thumbnails.get(sha).then(
    (svg) => box.replaceChildren(svg ? svg.cloneNode(true) : "Vide"),
    (err) => {
      console.error(err);
      thumbnails.delete(sha); // retried on the next render
      box.textContent = "Aperçu indisponible";
    },
  );
}

// Only previews cards near the screen: each one costs a GitHub request.
const thumbnailObserver = new IntersectionObserver((seen) => {
  for (const { isIntersecting, target } of seen) {
    if (!isIntersecting) continue;
    thumbnailObserver.unobserve(target);
    fillThumbnail(target);
  }
}, { rootMargin: "200px" });

// ---------- item menu ----------

let menuItem = null; // { kind: "drawing" | "folder", path } the menu was opened for

function openItemMenu(button, item) {
  menuItem = item;
  const menu = $("itemMenu");
  menu.showPopover();
  const rect = button.getBoundingClientRect();
  menu.style.top = `${Math.min(rect.bottom + 4, innerHeight - menu.offsetHeight - 8)}px`;
  menu.style.left = `${Math.max(8, rect.right - menu.offsetWidth)}px`;
}

$("itemRename").addEventListener("click", () => {
  $("itemMenu").hidePopover();
  askRename(menuItem);
});

$("itemDelete").addEventListener("click", () => {
  $("itemMenu").hidePopover();
  askDelete(menuItem);
});

// ---------- dialog ----------

let dialogAction = null;

// Shows the shared dialog. `name` / `folder` left undefined hide their field; `action` gets { name, folder }
// and may return a function to run once the dialog is closed.
function openDialog({ title, text = "", name, folder, folderLabel = "Dossier", excludeFolder, confirm, danger = false, action }) {
  $("dialogTitle").textContent = title;
  $("dialogText").textContent = text;
  $("dialogText").hidden = !text;
  $("nameField").hidden = name === undefined;
  $("nameInput").value = name ?? "";
  $("folderField").hidden = folder === undefined;
  $("folderLabel").textContent = folderLabel;
  fillFolderSelect(folder ?? "", excludeFolder);
  $("dialogError").textContent = "";
  $("dialogConfirm").textContent = confirm;
  $("dialogConfirm").classList.toggle("danger", danger);
  dialogAction = action;
  $("dialog").showModal();
  if (name !== undefined) $("nameInput").select();
}

function fillFolderSelect(selected, excludeFolder) {
  const folders = listFolders(entries).filter((f) => !excludeFolder || !isInside(f.path, excludeFolder));
  const options = [{ path: "", name: "Aucun dossier", depth: 0 }, ...folders].map((f) => {
    const option = document.createElement("option");
    option.value = f.path;
    option.textContent = "   ".repeat(f.depth) + f.name;
    option.selected = f.path === selected;
    return option;
  });
  $("folderSelect").replaceChildren(...options);
}

$("dialogForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const name = $("nameInput").value.trim();
  if (!$("nameField").hidden && !validName(name)) {
    $("dialogError").textContent = "Nom invalide : il ne doit pas être vide, ni contenir « / », « \\ » ou « .. », ni commencer par un point.";
    return;
  }
  const action = dialogAction; // the dialog may be reopened for another item while this waits in the queue
  $("dialogConfirm").disabled = $("dialogCancel").disabled = true;
  try {
    const afterClose = await exclusive(() => action({ name, folder: $("folderSelect").value }));
    $("dialog").close();
    renderHome();
    afterClose?.();
  } catch (err) {
    if (err instanceof AuthError) {
      $("dialog").close();
      showErrorOrLogin(err);
    } else {
      console.error(err);
      $("dialogError").textContent = describeError(err);
    }
  } finally {
    $("dialogConfirm").disabled = $("dialogCancel").disabled = false;
  }
});

$("dialogCancel").addEventListener("click", () => $("dialog").close());
// While its action runs, the dialog stays open so a failure is never shown in a closed dialog.
$("dialog").addEventListener("cancel", (e) => $("dialogConfirm").disabled && e.preventDefault());

// ---------- create, rename, move, delete ----------

function askNewDrawing() {
  openDialog({
    title: "Nouveau dessin", name: "", folder: selectedFolder, confirm: "Créer",
    action: async ({ name, folder }) => {
      const path = drawingPath(folder, name);
      await createDrawing(path);
      return () => navigateToDrawing(path);
    },
  });
}

function askNewFolder() {
  openDialog({
    title: "Nouveau dossier", name: "", folder: selectedFolder, folderLabel: "Dans", confirm: "Créer",
    action: ({ name, folder }) => createFolder(joinPath(folder, name)),
  });
}

$("newDrawing").addEventListener("click", askNewDrawing);
$("newFolder").addEventListener("click", askNewFolder);

function askRename({ kind, path }) {
  const isFolder = kind === "folder";
  openDialog({
    title: isFolder ? "Renommer ou déplacer le dossier" : "Renommer ou déplacer le dessin",
    name: isFolder ? baseName(path) : drawingName(path),
    folder: folderOf(path),
    folderLabel: "Dans",
    excludeFolder: isFolder ? path : undefined,
    confirm: "Enregistrer",
    action: ({ name, folder }) => moveItem(path, isFolder ? joinPath(folder, name) : drawingPath(folder, name)),
  });
}

function askDelete({ kind, path }) {
  const isFolder = kind === "folder";
  const inside = visibleDrawings().filter((d) => isInside(d.path, path)).length;
  openDialog({
    title: `Supprimer « ${isFolder ? baseName(path) : drawingName(path)} » ?`,
    text: isFolder
      ? `Le dossier et ses ${countLabel(inside)} disparaissent de Croquis. Ils restent récupérables dans l'historique du dépôt GitHub.`
      : "Le dessin disparaît de Croquis. Il reste récupérable dans l'historique du dépôt GitHub.",
    confirm: "Supprimer",
    danger: true,
    action: () => deleteItem(path),
  });
}

// Every function below writes to the repo: only call it inside exclusive().

async function createDrawing(path) {
  await saveThenFetchListing();
  if (pathExists(path)) throw new Error(`« ${drawingName(path)} » existe déjà dans ce dossier.`);
  const sha = await gh.write(path, serializeAsJSON([], {}, {}, "local"), undefined, `create ${path}`);
  commitDates.set(dateKey(path, sha), new Date());
  await fetchListing();
}

async function createFolder(path) {
  await saveThenFetchListing();
  if (pathExists(path)) throw new Error(`« ${path} » existe déjà.`);
  // Git has no empty folders: a hidden .keep file makes the folder exist.
  await gh.write(`${path}/.keep`, "", undefined, `create folder ${path}`);
  await fetchListing();
}

// Also follows the move in the selected folder and the open drawing.
async function moveItem(from, to) {
  if (from === to) return;
  await saveThenFetchListing();
  const changes = movePaths(entries, from, to);
  await gh.apply(
    changes.flatMap((c) => [{ path: c.to, sha: c.sha }, { path: c.from, sha: null }]),
    base,
    `move ${from} to ${to}`,
  );
  if (selectedFolder && isInside(selectedFolder, from)) selectedFolder = to + selectedFolder.slice(from.length);
  if (current && isInside(current.path, from)) retargetOpenDrawing(to + current.path.slice(from.length));
  await fetchListing();
}

// Also leaves the selected folder if it was deleted.
async function deleteItem(path) {
  await saveThenFetchListing();
  const doomed = entries.filter((e) => e.type === "blob" && isInside(e.path, path));
  if (doomed.length) await gh.apply(doomed.map((e) => ({ path: e.path, sha: null })), base, `delete ${path}`);
  if (selectedFolder && isInside(selectedFolder, path)) selectedFolder = "";
  await fetchListing();
}

// ---------- editor ----------

function hashPath() {
  try {
    return decodeURIComponent(location.hash.slice(1));
  } catch {
    throw new Error("Lien de dessin invalide : retour à l'accueil.");
  }
}

function navigateToDrawing(path) {
  location.hash = encodeURIComponent(path);
}

$("backHome").addEventListener("click", () => (location.hash = ""));
$("drawingName").addEventListener("click", () => current && askRename({ kind: "drawing", path: current.path }));

function showHome() {
  showView("home");
  renderHome();
}

// The URL hash names the open drawing: browser back returns home, a reload reopens the drawing.
// Reads the hash inside the queue, so a quick Back/Forward is judged against the state left by the operation before it.
async function followHash() {
  try {
    await exclusive(async () => {
      const path = hashPath();
      if (path && path !== current?.path) await mountDrawing(path);
      else if (!path && current) await unmountDrawing();
      else if (!path) showHome();
      else showView("editorView"); // same drawing, e.g. back from the login form
    });
  } catch (err) {
    if (current) history.pushState(null, "", `#${encodeURIComponent(current.path)}`); // stay on the unsaved drawing
    else {
      history.replaceState(null, "", location.pathname);
      showHome();
    }
    showErrorOrLogin(err);
  }
}

window.addEventListener("hashchange", () => gh && followHash());

function showDrawingTitle() {
  const name = drawingName(current.path);
  const folder = folderOf(current.path);
  document.title = `${name} — Croquis`;
  $("drawingName").textContent = name;
  $("drawingName").title = `${folder ? `${folder} / ` : ""}${name} — cliquer pour renommer ou déplacer`;
}

// Points the open drawing at its new path after a move, and updates the island, tab title and URL.
function retargetOpenDrawing(path) {
  current.path = path;
  showDrawingTitle();
  history.replaceState(null, "", `#${encodeURIComponent(path)}`);
}

// Only call inside exclusive().
async function mountDrawing(path) {
  await saveThenFetchListing(); // fresh sha, or the first save would look like a conflict
  const entry = entries.find((e) => e.type === "blob" && e.path === path);
  if (!entry || !isDrawing(path)) throw new Error(`Le dessin « ${drawingName(path)} » est introuvable.`);
  const json = await gh.read(entry.sha);
  const scene = await loadFromBlob(new Blob([json], { type: "application/json" }), null, null);
  current = { path, sha: entry.sha, json, fingerprint: undefined, dirty: false };
  showView("editorView");
  // A fresh `key` remounts the editor, so undo history never leaks between drawings.
  root.render(
    React.createElement(Excalidraw, {
      key: `${path}:${Date.now()}`,
      langCode: "fr-FR",
      theme,
      UIOptions: { canvasActions: { toggleTheme: true } },
      initialData: { elements: scene.elements, appState: scene.appState, files: scene.files, scrollToContent: true },
      excalidrawAPI: (api) => (excalidraw = api),
      onChange,
    }),
  );
  showDrawingTitle();
  showSync("saved");
}

// Only call inside exclusive(). Saves first, and stays on the drawing if that fails.
async function unmountDrawing() {
  await saveThenFetchListing();
  current = null;
  excalidraw = null;
  root.render(null);
  document.title = "Croquis";
  showHome();
}

// Cheap fingerprint: every edit bumps an element's version, so we skip serializing on scroll/zoom/selection.
function sceneFingerprint(elements, appState, files) {
  let sum = 0;
  for (const el of elements) sum += el.version;
  return `${elements.length}:${sum}:${Object.keys(files).length}:${appState.viewBackgroundColor}`;
}

// Excalidraw's change callback: follows its theme switch, and schedules a save when the scene changed.
function onChange(elements, appState, files) {
  if (appState.theme !== theme) saveAndApplyTheme(appState.theme);
  if (!current) return;
  const fingerprint = sceneFingerprint(elements, appState, files);
  if (current.fingerprint === undefined) return void (current.fingerprint = fingerprint); // first call = the scene just loaded
  if (fingerprint === current.fingerprint) return;
  current.fingerprint = fingerprint;
  current.dirty = true;
  showSync("dirty");
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flush, SAVE_DELAY);
}

function flush() {
  clearTimeout(saveTimer);
  saveTimer = null;
  return exclusive(saveNow).catch(showErrorOrLogin);
}

// Records the save time for the home grid, and shows it in the sync state and the island tooltip.
function recordSave(doc) {
  const now = new Date();
  commitDates.set(dateKey(doc.path, doc.sha), now);
  showSync("saved");
  document.querySelector(".island .sync").title = `Enregistré à ${now.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}`;
}

// Only call inside exclusive(). Writes the open drawing if it changed; on a conflict it switches the open
// drawing to a new "conflit" copy, on any other failure it schedules a retry.
async function saveNow() {
  const doc = current;
  if (!doc?.dirty || !excalidraw) return;
  doc.dirty = false;
  const json = serializeAsJSON(excalidraw.getSceneElements(), excalidraw.getAppState(), excalidraw.getFiles(), "local");
  if (json === doc.json) return showSync("saved");
  showSync("saving", "Enregistrement…");
  try {
    doc.sha = await gh.write(doc.path, json, doc.sha);
    doc.json = json;
    recordSave(doc);
  } catch (err) {
    if (err instanceof ConflictError) return saveConflictCopy(doc, json);
    keepForRetry(doc, err);
  }
}

// The file changed elsewhere (other device/tab): keep both versions, never overwrite.
async function saveConflictCopy(doc, json) {
  try {
    const path = conflictPath(doc.path);
    doc.sha = await gh.write(path, json, undefined, `conflict copy of ${doc.path}`);
    doc.json = json;
    retargetOpenDrawing(path);
    recordSave(doc);
    showSync("error", "Modifié ailleurs : ta version est dans la copie « conflit ».");
  } catch (err) {
    keepForRetry(doc, err);
  }
}

// Marks the drawing unsaved again and schedules another attempt (an expired token asks for a new one instead).
function keepForRetry(doc, err) {
  doc.dirty = true;
  if (err instanceof AuthError) return showErrorOrLogin(err);
  console.error(err);
  showSync("error", "Pas enregistré, nouvel essai…");
  saveTimer = setTimeout(flush, RETRY_DELAY);
}

window.addEventListener("beforeunload", (e) => {
  if (saveTimer || pending || current?.dirty) {
    flush();
    e.preventDefault();
  }
});

// Mobile browsers often skip beforeunload: save as soon as the tab is hidden.
document.addEventListener("visibilitychange", () => document.hidden && (saveTimer || current?.dirty) && flush());

// ---------- start ----------

saveAndApplyTheme(theme);
const savedLogin = JSON.parse(localStorage.getItem(LOGIN_STORE) || "null");
if (savedLogin) connect(savedLogin).catch((err) => showLogin(err instanceof AuthError ? TOKEN_EXPIRED : `Connexion impossible (${err.message}).`));
else showLogin();
