// Saving the open drawing: the single operation queue, autosave, retries and conflict copies.
// F1, F2 and F3 of docs/03-data-safety.md live here; tests/app/sync-engine.test.js checks them on the fake storage.
import { AuthError, ConflictError } from "../ports/storage.js";
import { conflictPath } from "../domain/paths.js";

const SAVE_DELAY = 2000;
const RETRY_DELAY = 10000;

/**
 * @param {object} deps
 * @param {import("../ports/storage.js").Storage} deps.storage
 * @param {import("../ports/clock.js").Clock} deps.clock
 * @param {import("../ports/editor.js").Editor} deps.editor
 * @param {(state: "saved" | "dirty" | "saving" | "error", message?: string) => void} deps.onStatus
 * @param {(path: string, sha: string, date: Date) => void} deps.onSaved   a version of the open drawing was stored
 * @param {(path: string) => void} deps.onRetarget   the open drawing now lives at another path
 * @param {(err: Error) => void} deps.onError   a failure the screen must show (or a refused session)
 */
export function createSyncEngine({ storage, clock, editor, onStatus, onSaved, onRetarget, onError }) {
  let current = null; // the open drawing: { path, sha, json, fingerprint, dirty }
  let saveTimer = null;
  let queue = Promise.resolve();
  let pending = 0; // queued or running operations, checked before the page closes

  // Every storage operation runs in this one queue: a save landing in the middle of a move
  // would rewrite the old path and leave the open drawing with a stale sha.
  function exclusive(fn) {
    pending++;
    const run = queue.then(fn).finally(() => pending--);
    queue = run.catch(() => {});
    return run;
  }

  function open({ path, sha, json }) {
    current = { path, sha, json, fingerprint: undefined, dirty: false };
  }

  function close() {
    current = null;
  }

  // Called on every editor change. The fingerprint changes only when the drawing does, so scroll,
  // zoom and selection never trigger a save. Schedules a save when the drawing changed.
  function noteChange(fingerprint) {
    if (!current) return;
    if (current.fingerprint === undefined) return void (current.fingerprint = fingerprint); // first call = the scene just loaded
    if (fingerprint === current.fingerprint) return;
    current.fingerprint = fingerprint;
    current.dirty = true;
    onStatus("dirty");
    clock.clearTimeout(saveTimer);
    saveTimer = clock.setTimeout(flush, SAVE_DELAY);
  }

  function flush() {
    clock.clearTimeout(saveTimer);
    saveTimer = null;
    return exclusive(saveNow).catch(onError);
  }

  // Only call inside exclusive(). A failed save must block the operation that follows,
  // or leaving the drawing would drop the unsaved edits.
  async function saveBeforeOperation() {
    clock.clearTimeout(saveTimer);
    saveTimer = null;
    await saveNow();
    if (current?.dirty) throw new Error("Le dessin ouvert n'a pas pu être enregistré : réessaie dans un instant.");
  }

  // Points the open drawing at its new path, after a move or a conflict copy.
  function retarget(path) {
    current.path = path;
    onRetarget(path);
  }

  // An edit made while the write was on its way is not in it: the status stays "dirty" until its own save.
  function recordSave(doc) {
    onSaved(doc.path, doc.sha, clock.now());
    onStatus(doc.dirty ? "dirty" : "saved");
  }

  // Only call inside exclusive(). Writes the open drawing if it changed; on a conflict it switches the open
  // drawing to a new "conflit" copy, on any other failure it schedules a retry.
  async function saveNow() {
    const doc = current;
    if (!doc?.dirty || !editor.mounted) return;
    doc.dirty = false;
    const json = editor.serialize();
    if (json === doc.json) return onStatus("saved");
    onStatus("saving", "Enregistrement…");
    try {
      doc.sha = await storage.write(doc.path, json, doc.sha);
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
      const path = conflictPath(doc.path, clock.now());
      doc.sha = await storage.write(path, json, undefined, `conflict copy of ${doc.path}`);
      doc.json = json;
      retarget(path);
      recordSave(doc);
      onStatus("error", "Modifié ailleurs : ta version est dans la copie « conflit ».");
    } catch (err) {
      keepForRetry(doc, err);
    }
  }

  // Marks the drawing unsaved again and schedules another attempt (a refused session asks to sign in instead).
  // Replaces any save already scheduled: two retries would each ask to sign in again.
  function keepForRetry(doc, err) {
    clock.clearTimeout(saveTimer);
    saveTimer = null;
    doc.dirty = true;
    if (err instanceof AuthError) return onError(err);
    console.error(err);
    onStatus("error", "Pas enregistré, nouvel essai…");
    saveTimer = clock.setTimeout(flush, RETRY_DELAY);
  }

  return {
    exclusive,
    open,
    close,
    noteChange,
    flush,
    saveBeforeOperation,
    retarget,
    /** The open drawing record, or null on the home screen. */
    get current() {
      return current;
    },
    /** An edit is waiting for its save (scheduled or failed). */
    get hasUnsavedEdit() {
      return Boolean(saveTimer || current?.dirty);
    },
    /** Anything at all is still to be written: closing the page now could lose it. */
    get hasPendingWork() {
      return Boolean(saveTimer || pending || current?.dirty);
    },
  };
}
