import { buildTree, isDrawing, validName, joinPath, movePaths, conflictPath, EXT } from "./lib.js";
import { createClient, AuthError, ConflictError } from "./github.js";

const XV = "0.18.1";
// Fonts and lazy chunks must come from esm.sh: it is the only CDN the CSP allows.
window.EXCALIDRAW_ASSET_PATH = `https://esm.sh/@excalidraw/excalidraw@${XV}/dist/prod/`;
const React = (await import("https://esm.sh/react@18.3.1")).default;
const { createRoot } = await import("https://esm.sh/react-dom@18.3.1/client");
const { Excalidraw, serializeAsJSON, loadFromBlob } = await import(
  `https://esm.sh/@excalidraw/excalidraw@${XV}?deps=react@18.3.1,react-dom@18.3.1`
);

const $ = (id) => document.getElementById(id);
$("loading").remove();
const STORE = "croquis";
const SAVE_DELAY = 2000;
const RETRY_DELAY = 10000;

let gh = null;
let entries = [];
let base = null; // commit + tree the current `entries` were listed from
const openFolders = new Set();
let current = null; // { path, sha, json, version, dirty }
let excalidraw = null; // editor API of the drawing currently mounted
let saveTimer = null;
let queue = Promise.resolve();
const root = createRoot($("editor"));

// ---------- status & errors ----------

function setStatus(text, isError = false) {
  $("status").textContent = text;
  $("status").classList.toggle("err", isError);
}

function handleError(err) {
  if (err instanceof AuthError) return showLogin("Ton jeton est invalide ou a expiré : colle un nouveau jeton.");
  console.error(err);
  setStatus(err.message.startsWith("GitHub") ? "Erreur GitHub, réessaie." : err.message, true);
}

// ---------- login ----------

function showLogin(message = "") {
  $("app").hidden = true;
  $("login").hidden = false;
  const saved = JSON.parse(localStorage.getItem(STORE) || "{}");
  $("owner").value = saved.owner || "";
  $("repo").value = saved.repo || "croquis-dessins";
  $("token").value = "";
  $("loginError").textContent = message;
}

async function connect(config) {
  gh = createClient(config);
  ({ entries, base } = await gh.listEntries());
  $("login").hidden = true;
  $("app").hidden = false;
  renderTree();
}

$("login").addEventListener("submit", async (e) => {
  e.preventDefault();
  const config = { owner: $("owner").value.trim(), repo: $("repo").value.trim(), token: $("token").value.trim() };
  try {
    await connect(config);
    localStorage.setItem(STORE, JSON.stringify(config));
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
  localStorage.removeItem(STORE);
  location.reload();
});

// ---------- tree ----------

async function refresh() {
  ({ entries, base } = await gh.listEntries());
  renderTree();
}

function renderTree() {
  const tree = buildTree(entries);
  const list = renderFolder(tree);
  $("tree").replaceChildren(list);
  if (!tree.folders.length && !tree.drawings.length) {
    const p = document.createElement("p");
    p.className = "empty-tree";
    p.textContent = "Aucun dessin pour l'instant. Crée ton premier avec « + Dessin ».";
    $("tree").append(p);
  }
}

function renderFolder(folder) {
  const ul = document.createElement("ul");
  for (const f of folder.folders) {
    const li = document.createElement("li");
    const details = document.createElement("details");
    details.open = openFolders.has(f.path);
    details.addEventListener("toggle", () => (details.open ? openFolders.add(f.path) : openFolders.delete(f.path)));
    const summary = document.createElement("summary");
    summary.className = "row";
    summary.append(nameSpan(f.name), tools(f.path, false));
    details.append(summary, renderFolder(f));
    li.append(details);
    ul.append(li);
  }
  for (const d of folder.drawings) {
    const li = document.createElement("li");
    li.className = "row" + (current?.path === d.path ? " active" : "");
    const open = document.createElement("button");
    open.className = "name";
    open.textContent = d.name;
    open.addEventListener("click", () => openDrawing(d.path));
    if (current?.path === d.path) open.setAttribute("aria-current", "true");
    li.append(open, tools(d.path, true));
    ul.append(li);
  }
  return ul;
}

function nameSpan(text) {
  const span = document.createElement("span");
  span.className = "name";
  span.textContent = text;
  return span;
}

function tools(path, drawing) {
  const box = document.createElement("span");
  box.className = "tools";
  const rename = document.createElement("button");
  rename.textContent = "Renommer";
  rename.setAttribute("aria-label", `Renommer ou déplacer ${path}`);
  rename.addEventListener("click", (e) => {
    e.preventDefault(); // keep the folder from toggling
    askPath("Renommer / déplacer", drawing ? path.slice(0, -EXT.length) : path, (to) => move(path, drawing ? to + EXT : to));
  });
  const del = document.createElement("button");
  del.textContent = "Supprimer";
  del.setAttribute("aria-label", `Supprimer ${path}`);
  let armed = null;
  del.addEventListener("click", (e) => {
    e.preventDefault();
    if (!armed) {
      del.textContent = "Confirmer ?";
      del.classList.add("confirm");
      armed = setTimeout(() => { armed = null; del.textContent = "Supprimer"; del.classList.remove("confirm"); }, 3000);
      return;
    }
    clearTimeout(armed);
    remove(path);
  });
  box.append(rename, del);
  return box;
}

// ---------- inline path form (create / rename / move) ----------

let onPath = null;

function askPath(label, value, callback) {
  onPath = callback;
  $("pathLabel").textContent = label;
  $("pathError").textContent = "";
  $("pathForm").hidden = false;
  $("pathInput").value = value;
  $("pathInput").focus();
}

function closePathForm() {
  $("pathForm").hidden = true;
  onPath = null;
}

$("pathForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const parts = $("pathInput").value.split("/").map((p) => p.trim()).filter(Boolean);
  if (!parts.length || !parts.every(validName)) {
    $("pathError").textContent = "Nom invalide : pas vide, sans « \\ » ni « .. », et sans point au début.";
    return;
  }
  try {
    setStatus("Enregistrement…");
    const action = onPath; // the form may be reused for another item while this waits in the queue
    await exclusive(() => action(parts.join("/")));
    setStatus("Enregistré");
    closePathForm();
  } catch (err) {
    if (err instanceof AuthError) return handleError(err);
    setStatus("");
    $("pathError").textContent = err.status ? "GitHub a refusé l'opération, réessaie." : err.message;
  }
});

$("pathInput").addEventListener("keydown", (e) => e.key === "Escape" && closePathForm());

const currentFolder = () => (current?.path.includes("/") ? current.path.slice(0, current.path.lastIndexOf("/")) : "");

function newDrawing() {
  askPath("Nouveau dessin", joinPath(currentFolder(), ""), async (path) => {
    const file = path + EXT;
    await refreshEntries();
    if (entries.some((e) => e.path === file)) throw new Error(`« ${path} » existe déjà.`);
    const json = serializeAsJSON([], {}, {}, "local");
    const sha = await gh.writeFile(file, json, undefined, `create ${file}`);
    openParents(file);
    await refresh();
    await loadDrawing(file, { sha, json });
  });
}

$("newDrawing").addEventListener("click", newDrawing);
$("placeholderNew").addEventListener("click", newDrawing);

$("newFolder").addEventListener("click", () =>
  askPath("Nouveau dossier", joinPath(currentFolder(), ""), async (path) => {
    await refreshEntries();
    if (entries.some((e) => e.path === path)) throw new Error(`« ${path} » existe déjà.`);
    // Git has no empty folders: a hidden .keep file makes the folder exist.
    await gh.writeFile(`${path}/.keep`, "", undefined, `create folder ${path}`);
    openParents(`${path}/.keep`);
    await refresh();
  }),
);

function openParents(path) {
  const parts = path.split("/").slice(0, -1);
  parts.forEach((_, i) => openFolders.add(parts.slice(0, i + 1).join("/")));
}

// Every repo operation runs in this one queue: a save landing in the middle of a move
// would rewrite the old path and leave the open drawing with a stale sha.
let pending = 0; // queued or running operations, checked before the page closes
function exclusive(fn) {
  pending++;
  const run = queue.then(fn).finally(() => pending--);
  queue = run.catch(() => {});
  return run;
}

// Only call inside exclusive(). Saves first, then reads fresh shas (an autosave changes them).
async function refreshEntries() {
  clearTimeout(saveTimer);
  saveTimer = null;
  await saveNow();
  // A failed save must block the operation, or switching drawing would drop the unsaved edits.
  if (current?.dirty) throw new Error("Le dessin ouvert n'a pas pu être enregistré : réessaie dans un instant.");
  ({ entries, base } = await gh.listEntries());
}

async function move(from, to) {
  await refreshEntries();
  const changes = movePaths(entries, from, to);
  await gh.commitChanges(
    changes.flatMap((c) => [{ path: c.to, sha: c.sha }, { path: c.from, sha: null }]),
    `move ${from} to ${to}`,
    base,
  );
  if (current && (current.path === from || current.path.startsWith(`${from}/`))) {
    current.path = to + current.path.slice(from.length);
    setTitle();
  }
  openParents(isDrawing(to) ? to : `${to}/x`);
  await refresh();
}

function remove(path) {
  return exclusive(async () => {
    await refreshEntries();
    const doomed = entries.filter((e) => e.type === "blob" && (e.path === path || e.path.startsWith(`${path}/`)));
    if (!doomed.length) return refresh();
    await gh.commitChanges(doomed.map((e) => ({ path: e.path, sha: null })), `delete ${path}`, base);
    if (current && (current.path === path || current.path.startsWith(`${path}/`))) closeDrawing();
    await refresh();
  }).catch(handleError);
}

// ---------- editor ----------

function setTitle() {
  const name = current ? current.path.slice(0, -EXT.length) : "";
  document.title = name ? `${name} — Croquis` : "Croquis";
  $("mobileTitle").textContent = name;
}

function closeDrawing() {
  current = null;
  excalidraw = null;
  root.render(null);
  $("placeholder").hidden = false;
  setTitle();
}

function openDrawing(path) {
  return exclusive(() => loadDrawing(path)).catch(handleError);
}

// Only call inside exclusive().
async function loadDrawing(path, preloaded) {
  setStatus("Ouverture…");
  if (!preloaded) await refreshEntries(); // fresh sha, or the first save would look like a conflict
  const sha = preloaded?.sha ?? entries.find((e) => e.path === path)?.sha;
  const json = preloaded?.json ?? (await gh.readBlob(sha));
  const scene = await loadFromBlob(new Blob([json], { type: "application/json" }), null, null);
  current = { path, sha, json, version: undefined, dirty: false };
  $("placeholder").hidden = true;
  // A fresh `key` remounts the editor, so undo history never leaks between drawings.
  root.render(
    React.createElement(Excalidraw, {
      key: `${path}:${Date.now()}`,
      langCode: "fr-FR",
      initialData: { elements: scene.elements, appState: scene.appState, files: scene.files, scrollToContent: true },
      excalidrawAPI: (api) => (excalidraw = api),
      onChange,
    }),
  );
  setTitle();
  renderTree();
  setStatus("Enregistré");
  $("side").classList.remove("open");
  $("toggleSide").setAttribute("aria-expanded", "false");
}

// Cheap fingerprint: every edit bumps an element's version, so we skip serializing on scroll/zoom/selection.
function fingerprint(elements, appState, files) {
  let sum = 0;
  for (const el of elements) sum += el.version;
  return `${elements.length}:${sum}:${Object.keys(files).length}:${appState.viewBackgroundColor}`;
}

function onChange(elements, appState, files) {
  if (!current) return;
  const v = fingerprint(elements, appState, files);
  if (current.version === undefined) return void (current.version = v); // first call = the scene just loaded
  if (v === current.version) return;
  current.version = v;
  current.dirty = true;
  setStatus("Modifié");
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flush, SAVE_DELAY);
}

function flush() {
  clearTimeout(saveTimer);
  saveTimer = null;
  return exclusive(saveNow).catch(handleError);
}

async function saveNow() {
  const doc = current;
  if (!doc?.dirty || !excalidraw) return;
  doc.dirty = false;
  const json = serializeAsJSON(excalidraw.getSceneElements(), excalidraw.getAppState(), excalidraw.getFiles(), "local");
  if (json === doc.json) return setStatus("Enregistré");
  setStatus("Enregistrement…");
  try {
    doc.sha = await gh.writeFile(doc.path, json, doc.sha);
    doc.json = json;
    setStatus("Enregistré");
  } catch (err) {
    if (err instanceof ConflictError) return saveConflictCopy(doc, json);
    doc.dirty = true;
    if (err instanceof AuthError) return handleError(err);
    console.error(err);
    setStatus("Pas enregistré, nouvel essai…", true);
    saveTimer = setTimeout(flush, RETRY_DELAY);
  }
}

// The file changed elsewhere (other device/tab): keep both versions, never overwrite.
async function saveConflictCopy(doc, json) {
  try {
    const path = conflictPath(doc.path);
    doc.sha = await gh.writeFile(path, json, undefined, `conflict copy of ${doc.path}`);
    doc.path = path;
    doc.json = json;
    setTitle();
    await refresh();
    setStatus("Modifié ailleurs : ta version est dans la copie « conflit ».", true);
  } catch (err) {
    doc.dirty = true;
    if (err instanceof AuthError) return handleError(err);
    console.error(err);
    setStatus("Pas enregistré, nouvel essai…", true);
    saveTimer = setTimeout(flush, RETRY_DELAY);
  }
}

window.addEventListener("beforeunload", (e) => {
  if (saveTimer || pending || current?.dirty) {
    flush();
    e.preventDefault();
  }
});

// Mobile browsers often skip beforeunload: save as soon as the tab is hidden.
document.addEventListener("visibilitychange", () => document.hidden && (saveTimer || current?.dirty) && flush());

$("toggleSide").addEventListener("click", () => {
  const open = $("side").classList.toggle("open");
  $("toggleSide").setAttribute("aria-expanded", String(open));
});

// ---------- start ----------

const saved = JSON.parse(localStorage.getItem(STORE) || "null");
if (saved) connect(saved).catch((err) => showLogin(err instanceof AuthError ? "Ton jeton a expiré : colle un nouveau jeton." : `Connexion impossible (${err.message}).`));
else showLogin();
