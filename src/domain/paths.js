// Path rules of the drawings storage: pure, no DOM, no network.
import { UserError } from "./errors.js";

export const EXT = ".excalidraw";

export const isDrawing = (path) => path.endsWith(EXT);

export const joinPath = (dir, name) => (dir ? `${dir}/${name}` : name);

// True for the folder itself and everything below it ("cours" contains "cours/x", not "coursier").
export const isInside = (path, folder) => path === folder || path.startsWith(`${folder}/`);

export const folderOf = (path) => (path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "");

export const baseName = (path) => path.slice(path.lastIndexOf("/") + 1);

export const drawingName = (path) => baseName(path).slice(0, -EXT.length);

export const drawingPath = (folder, name) => joinPath(folder, name + EXT);

// Dot-prefixed segments (.keep, .skizz/) are app internals, never shown.
export const isHidden = (path) => path.split("/").some((part) => part.startsWith("."));

// A path someone else chose (a shared space) that may be written here: a drawing, in no hidden or parent folder.
export const isSafeDrawingPath = (path) =>
  typeof path === "string" && path.length <= 300 && isDrawing(path) && !path.includes("\\") &&
  path.split("/").every((part) => part !== "" && !part.startsWith("."));

export function validName(name) {
  const n = name.trim();
  return n !== "" && !/[\\/]/.test(n) && !n.startsWith(".") && !n.includes("..");
}

// Every file to move when `from` (a drawing or a folder) becomes `to`.
export function movePaths(entries, from, to) {
  if (isInside(to, from)) throw new UserError("error.intoItself");
  const changes = entries
    .filter((e) => e.type === "blob" && isInside(e.path, from))
    .map((e) => ({ from: e.path, to: to + e.path.slice(from.length), sha: e.sha }));
  if (!changes.length) throw new UserError("error.missing", { name: from });
  const taken = new Set(entries.map((e) => e.path));
  if (taken.has(to) || changes.some((c) => taken.has(c.to))) throw new UserError("error.exists", { name: to });
  return changes;
}

export function conflictPath(path, date = new Date()) {
  const p = (n) => String(n).padStart(2, "0");
  // Seconds included: two conflicts on the same drawing within a minute must not collide.
  const stamp = `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())} ${p(date.getHours())}h${p(date.getMinutes())}m${p(date.getSeconds())}s`;
  return `${path.slice(0, -EXT.length)} (conflit ${stamp})${EXT}`;
}
