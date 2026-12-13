// The drawings and folders in storage: the listing, its dates, the folder being viewed, and the operations
// that change them (create, move, delete). Every operation that writes runs inside the sync engine's queue.
import { isDrawing, isInside, drawingName, drawingPath, movePaths } from "../domain/paths.js";
import { listDrawings, listFolders } from "../domain/listing.js";
import { UserError } from "../domain/errors.js";

const dateKey = (path, sha) => `${path}\n${sha}`;

/**
 * @param {object} deps
 * @param {import("../ports/storage.js").Storage} deps.storage
 * @param {ReturnType<import("./sync-engine.js").createSyncEngine>} deps.engine
 * @param {import("../ports/editor.js").Editor} deps.editor
 * @param {[string, string][]} [deps.savedDates]   dates kept from an earlier visit, as saveDates gave them
 * @param {(dates: [string, string][]) => void} [deps.saveDates]   keeps the dates for the next visit: a file
 *   version's date never changes, so a returning user does not wait for them again
 * @param {(listing: { entries: object[], base: object, complete: boolean }) => void} [deps.saveListing]
 *   keeps each fresh listing, for restoreListing on the next visit
 * @param {(from: string, to: string) => Promise<void>} [deps.onMoved]   part of a move: shares follow the drawing
 * @param {(path: string) => Promise<void>} [deps.onDeleted]   part of a deletion: its shares end
 */
export function createWorkspace({ storage, engine, editor, savedDates = [], saveDates = () => {}, saveListing = () => {}, onMoved = async () => {}, onDeleted = async () => {}, onRestored = async () => {} }) {
  let entries = [];
  let base = null; // commit + tree the current `entries` were listed from
  let complete = true; // false when the storage could not list everything
  // `${path}\n${sha}` -> Date of the last commit touching that file version
  const commitDates = new Map(savedDates.map(([key, iso]) => [key, new Date(iso)]));

  // Keeps only the dates of the files listed now, so the kept dates never outgrow the repository.
  function keepDates() {
    const listed = new Set(entries.map((e) => dateKey(e.path, e.sha)));
    saveDates([...commitDates].filter(([key]) => listed.has(key)).map(([key, date]) => [key, date.toISOString()]));
  }
  let selectedFolder = ""; // "" = all drawings

  // Replaces the listing with the storage's current state, and fills in missing commit dates.
  async function fetchListing() {
    ({ entries, base, complete } = await storage.list());
    saveListing({ entries, base, complete });
    const missing = entries.filter((e) => e.type === "blob" && isDrawing(e.path) && !commitDates.has(dateKey(e.path, e.sha)));
    if (missing.length) {
      try {
        const dates = await storage.lastModified(missing.map((e) => e.path));
        for (const e of missing) if (dates.has(e.path)) commitDates.set(dateKey(e.path, e.sha), dates.get(e.path));
      } catch (err) {
        // Dates only sort the grid: a failed date query must never block a save, a move or opening a drawing.
        console.error("Modification dates unavailable:", err);
      }
    }
    keepDates();
  }

  function visibleDrawings() {
    const modified = new Map();
    for (const e of entries) if (commitDates.has(dateKey(e.path, e.sha))) modified.set(e.path, commitDates.get(dateKey(e.path, e.sha)));
    return listDrawings(entries, modified);
  }

  // Shows the listing kept from an earlier visit while the storage is asked for the current one. Only
  // for display: every operation below, and opening a drawing, lists again before acting.
  function restoreListing(listing) {
    ({ entries, base, complete } = listing);
  }

  const pathExists = (path) => entries.some((e) => e.path === path);

  const drawingEntry = (path) => entries.find((e) => e.type === "blob" && e.path === path && isDrawing(path));

  function recordModified(path, sha, date) {
    commitDates.set(dateKey(path, sha), date); // kept for the next visit by the next listing
  }

  // Only call inside the queue. Saves the open drawing first, so the listing has its fresh sha.
  async function saveThenFetchListing() {
    await engine.saveBeforeOperation();
    await fetchListing();
  }

  // Moves and deletes act on every listed file below a path: on an incomplete listing they would miss some.
  function refuseIfIncomplete() {
    if (!complete) throw new UserError("error.tooBig");
  }

  // Every function below writes to storage: only call it inside the queue.

  async function createDrawing(path) {
    await saveThenFetchListing();
    if (pathExists(path)) throw new UserError("error.existsInFolder", { name: drawingName(path) });
    const sha = await storage.write(path, await editor.emptyDrawing(), undefined, `create ${path}`);
    recordModified(path, sha, new Date());
    await fetchListing();
  }

  /** A copy of a drawing under a new path: its content as last stored, with a history of its own. */
  async function duplicateDrawing(from, to) {
    await saveThenFetchListing();
    const entry = drawingEntry(from);
    if (!entry) throw new UserError("error.notFound", { name: drawingName(from) });
    if (pathExists(to)) throw new UserError("error.existsInFolder", { name: drawingName(to) });
    const sha = await storage.write(to, await storage.read(entry.sha), undefined, `copy ${from} to ${to}`);
    recordModified(to, sha, new Date());
    await fetchListing();
  }

  const MAX_IMPORT = 5_000_000; // characters: well under what GitHub stores in one file

  /** Stores a drawing file the person picked, under a free name in `folder`; returns its path. */
  async function importDrawing(filename, text, folder = "") {
    let scene;
    try {
      scene = JSON.parse(text);
    } catch {
      scene = null;
    }
    if (text.length > MAX_IMPORT) throw new UserError("error.importTooBig", { name: filename });
    if (scene?.type !== "excalidraw" || !Array.isArray(scene.elements)) throw new UserError("error.importInvalid", { name: filename });
    await saveThenFetchListing();
    const base = filename.replace(/\.(excalidraw|json)$/i, "").trim() || "Imported";
    let path = drawingPath(folder, base);
    for (let n = 2; pathExists(path); n++) path = drawingPath(folder, `${base} (${n})`);
    const sha = await storage.write(path, text, undefined, `import ${path}`);
    recordModified(path, sha, new Date());
    await fetchListing();
    return path;
  }

  async function createFolder(path) {
    await saveThenFetchListing();
    if (pathExists(path)) throw new UserError("error.exists", { name: path });
    // Git has no empty folders: a hidden .keep file makes the folder exist.
    await storage.write(`${path}/.keep`, "", undefined, `create folder ${path}`);
    await fetchListing();
  }

  // Also follows the move in the selected folder and the open drawing.
  async function moveItem(from, to) {
    if (from === to) return;
    await saveThenFetchListing();
    refuseIfIncomplete();
    const changes = movePaths(entries, from, to);
    await storage.apply(
      changes.flatMap((c) => [{ path: c.to, sha: c.sha }, { path: c.from, sha: null }]),
      base,
      `move ${from} to ${to}`,
    );
    if (selectedFolder && isInside(selectedFolder, from)) selectedFolder = to + selectedFolder.slice(from.length);
    const open = engine.current;
    if (open && isInside(open.path, from)) engine.retarget(to + open.path.slice(from.length));
    await onMoved(from, to);
    await fetchListing();
  }

  // Also leaves the selected folder if it was deleted.
  async function deleteItem(path) {
    await saveThenFetchListing();
    refuseIfIncomplete();
    const doomed = entries.filter((e) => e.type === "blob" && isInside(e.path, path));
    if (doomed.length) await storage.apply(doomed.map((e) => ({ path: e.path, sha: null })), base, `delete ${path}`);
    if (selectedFolder && isInside(selectedFolder, path)) selectedFolder = "";
    await onDeleted(path);
    await fetchListing();
  }

  // No listing needed: the storage reads the history itself.
  async function versionsOf(path) {
    await engine.saveBeforeOperation();
    return storage.history(path);
  }

  // Restoring writes the old content as a new version: no version is erased.
  async function restoreVersion(path, version) {
    await saveThenFetchListing();
    const entry = drawingEntry(path);
    if (!entry) throw new UserError("error.missing", { name: drawingName(path) });
    const sha = await storage.write(path, await storage.readAt(version), entry.sha, `restore ${path}`);
    recordModified(path, sha, new Date());
    await onRestored([path]); // written without the editor: shared copies must be told
    await fetchListing();
  }

  // What was deleted and is not back since.
  async function deletedItems() {
    await saveThenFetchListing();
    return (await storage.deletions()).filter((d) => !pathExists(d.path));
  }

  // Brings back every file the deleted drawing or folder held, in one change, overwriting nothing.
  async function restoreDeleted({ path, parent }) {
    await saveThenFetchListing();
    const files = await storage.filesAt(parent, path);
    const taken = files.find((f) => pathExists(f.path));
    if (taken || pathExists(path)) throw new UserError("error.exists", { name: taken?.path ?? path });
    await storage.apply(files, base, `restore ${path}`);
    await onRestored(files.map((f) => f.path));
    await fetchListing();
  }

  return {
    deletedItems,
    restoreDeleted,
    versionsOf,
    restoreVersion,
    fetchListing,
    restoreListing,
    saveThenFetchListing,
    visibleDrawings,
    folders: () => listFolders(entries),
    drawingEntry,
    recordModified,
    createDrawing,
    duplicateDrawing,
    importDrawing,
    createFolder,
    moveItem,
    deleteItem,
    get selectedFolder() {
      return selectedFolder;
    },
    selectFolder(path) {
      selectedFolder = path;
    },
  };
}
