// The address bar names the open drawing (`#` + encoded path): Back returns home, a reload reopens it.
import { UserError } from "../domain/errors.js";

export function hashPath() {
  try {
    return decodeURIComponent(location.hash.slice(1));
  } catch {
    throw new UserError("error.badLink");
  }
}

/**
 * The library catalog comes back with "#addLibrary=<url>" in place of a drawing: returns that url and puts
 * the address back on `openPath` (or home). Null for any other address.
 */
export function takeLibraryLink(openPath) {
  const url = new URLSearchParams(location.hash.slice(1)).get("addLibrary");
  if (url) history.replaceState(null, "", openPath ? `#${encodeURIComponent(openPath)}` : location.pathname);
  return url;
}

/** The share link this page was opened with ("#view=<space>.<key>"), or null. */
export function viewLink() {
  const [id, key] = (new URLSearchParams(location.hash.slice(1)).get("view") ?? "").split(".");
  return /^[\w-]{1,64}$/.test(id) && /^[\w-]{20,128}$/.test(key ?? "") ? { id, key } : null;
}

export function navigateToDrawing(path) {
  location.hash = encodeURIComponent(path);
}

export function navigateHome() {
  location.hash = "";
}

/** Shows `path` in the address without a new history entry (after a move or a conflict copy). */
export function replaceAddress(path) {
  history.replaceState(null, "", `#${encodeURIComponent(path)}`);
}

/** Puts the open drawing back in the address after a navigation away from it failed. */
export function restoreAddress(path) {
  history.pushState(null, "", `#${encodeURIComponent(path)}`);
}

/** Drops a drawing address that could not be opened. */
export function clearAddress() {
  history.replaceState(null, "", location.pathname);
}
