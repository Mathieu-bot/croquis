// Pure helpers (no DOM, no network) so they can be tested with `node --test`.

export const EXT = ".excalidraw";

export const isDrawing = (path) => path.endsWith(EXT);

export const joinPath = (dir, name) => (dir ? `${dir}/${name}` : name);

// True for the folder itself and everything below it ("cours" contains "cours/x", not "coursier").
export const isInside = (path, folder) => path === folder || path.startsWith(`${folder}/`);

export const folderOf = (path) => (path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "");

export const baseName = (path) => path.slice(path.lastIndexOf("/") + 1);

export const drawingName = (path) => baseName(path).slice(0, -EXT.length);

export const drawingPath = (folder, name) => joinPath(folder, name + EXT);

// Dot-prefixed segments (.keep, .croquis/) are app internals, never shown.
const isHidden = (path) => path.split("/").some((part) => part.startsWith("."));

export function validName(name) {
  const n = name.trim();
  return n !== "" && !/[\\/]/.test(n) && !n.startsWith(".") && !n.includes("..");
}

export const PALETTE = ["#4dabf7", "#f59f00", "#40c057", "#fa5252", "#be4bdb", "#12b886", "#fd7e14", "#5c7cfa"];

// Derived from the name, so a folder keeps its color on every device with nothing to store.
export function folderColor(name) {
  let hash = 0;
  for (const ch of name) hash = (hash * 31 + ch.codePointAt(0)) >>> 0;
  return PALETTE[hash % PALETTE.length];
}

// Visible drawings, most recently modified first; `modifiedByPath` maps path -> Date.
export function listDrawings(entries, modifiedByPath) {
  const drawings = entries
    .filter((e) => e.type === "blob" && isDrawing(e.path) && !isHidden(e.path))
    .map((e) => ({
      path: e.path,
      name: drawingName(e.path),
      folder: folderOf(e.path),
      sha: e.sha,
      modified: modifiedByPath.get(e.path) ?? null,
    }));
  return drawings.sort((a, b) => (b.modified ?? 0) - (a.modified ?? 0) || a.name.localeCompare(b.name, "fr"));
}

// Visible folders in tree order, each with its depth and how many drawings it holds (sub-folders included).
export function listFolders(entries) {
  const drawingPaths = entries.filter((e) => e.type === "blob" && isDrawing(e.path) && !isHidden(e.path)).map((e) => e.path);
  return entries
    .filter((e) => e.type === "tree" && !isHidden(e.path))
    .map((e) => e.path)
    .sort((a, b) => a.localeCompare(b, "fr"))
    .map((path) => ({
      path,
      name: baseName(path),
      depth: path.split("/").length - 1,
      count: drawingPaths.filter((p) => isInside(p, path)).length,
    }));
}

const searchable = (text) => text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

export const matchesSearch = (drawing, query) =>
  searchable(`${drawing.folder}/${drawing.name}`).includes(searchable(query.trim()));

const DAY = 86400000;
const startOfDay = (date) => new Date(date.getFullYear(), date.getMonth(), date.getDate());
const daysBetween = (date, now) => Math.round((startOfDay(now) - startOfDay(date)) / DAY);

export function relativeTime(date, now = new Date()) {
  if (!date) return "";
  const minutes = Math.floor((now - date) / 60000);
  const days = daysBetween(date, now);
  if (minutes < 1) return "à l'instant";
  if (minutes < 60) return `il y a ${minutes} min`;
  if (days === 0) return `il y a ${Math.floor(minutes / 60)} h`;
  if (days === 1) return "hier";
  if (days < 7) return `il y a ${days} j`;
  const sameYear = date.getFullYear() === now.getFullYear();
  return date.toLocaleDateString("fr-FR", { day: "numeric", month: "short", ...(sameYear ? {} : { year: "numeric" }) });
}

const recencyLabel = (date, now) => {
  const days = date ? daysBetween(date, now) : Infinity;
  return days === 0 ? "Aujourd'hui" : days < 7 ? "Cette semaine" : "Plus tôt";
};

// Splits an already sorted list into "Aujourd'hui" / "Cette semaine" / "Plus tôt", skipping empty groups.
export function groupByRecency(drawings, now = new Date()) {
  const groups = [];
  for (const drawing of drawings) {
    const label = recencyLabel(drawing.modified, now);
    if (groups.at(-1)?.label !== label) groups.push({ label, drawings: [] });
    groups.at(-1).drawings.push(drawing);
  }
  return groups;
}

// Every file to move when `from` (a drawing or a folder) becomes `to`.
export function movePaths(entries, from, to) {
  if (isInside(to, from)) throw new Error("Impossible de déplacer un dossier dans lui-même.");
  const changes = entries
    .filter((e) => e.type === "blob" && isInside(e.path, from))
    .map((e) => ({ from: e.path, to: to + e.path.slice(from.length), sha: e.sha }));
  if (!changes.length) throw new Error(`« ${from} » introuvable.`);
  const taken = new Set(entries.map((e) => e.path));
  if (taken.has(to) || changes.some((c) => taken.has(c.to))) throw new Error(`« ${to} » existe déjà.`);
  return changes;
}

export function toBase64(text) {
  const bytes = new TextEncoder().encode(text);
  let bin = "";
  // Chunked: spreading a huge array into fromCharCode overflows the call stack.
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

export function conflictPath(path, date = new Date()) {
  const p = (n) => String(n).padStart(2, "0");
  // Seconds included: two conflicts on the same drawing within a minute must not collide.
  const stamp = `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())} ${p(date.getHours())}h${p(date.getMinutes())}m${p(date.getSeconds())}s`;
  return `${path.slice(0, -EXT.length)} (conflit ${stamp})${EXT}`;
}
