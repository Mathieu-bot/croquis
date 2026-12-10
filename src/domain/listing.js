// What the home screen shows: drawings, folders, search, folder colors. Pure.
import { isDrawing, isHidden, isInside, folderOf, baseName, drawingName } from "./paths.js";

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
