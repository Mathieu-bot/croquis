// The address bar names the open drawing (`#` + encoded path): Back returns home, a reload reopens it.
import { UserError } from "../domain/errors.js";

export function hashPath() {
  try {
    return decodeURIComponent(location.hash.slice(1));
  } catch {
    throw new UserError("error.badLink");
  }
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
