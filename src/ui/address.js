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

/** The live session this page was opened with ("#live=<room>,<pass>,<key>[,<public>[,<private>]]"), or null. Kept in the address: a reload rejoins. */
export function liveLink() {
  const params = new URLSearchParams(location.hash.slice(1));
  const [room, token, key, pub, priv] = (params.get("live") ?? "").split(",");
  const presentPub = params.get("present");
  // The share links that take comments travel with the room, so a guest can read and add them too.
  const comments = (params.get("comments") ?? "").split(";").filter(Boolean).map((entry) => {
    const [id, key, policy] = entry.split(".");
    return { id, key, comments: policy };
  }).filter((space) => /^[\w-]{1,64}$/.test(space.id) && /^[\w-]{20,128}$/.test(space.key ?? "") && ["anyone", "signed-in"].includes(space.comments));
  const signed = pub !== undefined; // a link with the public key is of a signed room: with the private one too, it may edit
  const sound = /^[\w-]{22}$/.test(room) && /^\d+\.[\w-]{43}$/.test(token ?? "") && /^[\w-]{20,128}$/.test(key ?? "")
    && (!signed || /^[\w-]{86,90}$/.test(pub)) && (priv === undefined || /^[\w-]{100,300}$/.test(priv))
    && (presentPub === null || (signed && /^[\w-]{86,90}$/.test(presentPub)));
  return sound ? { room, token, key, ...(signed && { pub }), ...(priv !== undefined && { priv }), ...(presentPub !== null && { presentPub }), ...(comments.length && { comments }) } : null;
}

/** The remote this page was opened with ("#remote=<room>,<pass>,<key>"), or null. */
export function remoteLink() {
  const [room, token, key] = (new URLSearchParams(location.hash.slice(1)).get("remote") ?? "").split(",");
  return /^[\w-]{22}$/.test(room) && /^\d+\.[\w-]{43}$/.test(token ?? "") && /^[\w-]{20,128}$/.test(key ?? "") ? { room, token, key } : null;
}

/**
 * An invitation to a shared folder ("#join=<space>.<key>.<invite>.<name>"): returns it and puts the address
 * back home. Null for any other address.
 */
export function takeJoinLink() {
  const value = new URLSearchParams(location.hash.slice(1)).get("join");
  if (!value) return null;
  history.replaceState(null, "", location.pathname);
  const [id, key, invite, ...name] = value.split(".");
  const valid = /^[\w-]{1,64}$/.test(id) && /^[\w-]{20,128}$/.test(key ?? "") && /^[\w-]{20,128}$/.test(invite ?? "");
  return valid ? { id, key, invite, name: name.join(".") } : null;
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
