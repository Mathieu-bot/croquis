// Saving the open drawing: the single operation queue, autosave, retries, merges and conflict copies.
// F1, F2 and F3 of docs/03-data-safety.md live here; tests/app/sync-engine.test.js checks them on the fake storage.
import { AuthError, ConflictError } from "../ports/storage.js";
import { conflictPath } from "../domain/paths.js";
import { mergeDrawings, sameDrawing } from "../domain/merge.js";
import { UserError } from "../domain/errors.js";

const SAVE_DELAY = 2000;
const RETRY_DELAY = 10000;
const DRAFT_DELAY = 300; // F5: a draft exists within 500 ms of a change
const MERGE_TRIES = 3; // others may write between the read and the merged write

const NO_DRAFTS = { put: async () => {}, remove: async () => {} };

/**
 * @param {object} deps
 * @param {import("../ports/storage.js").Storage} deps.storage
 * @param {import("../ports/clock.js").Clock} deps.clock
 * @param {import("../ports/editor.js").Editor} deps.editor
 * @param {(state: "saved" | "dirty" | "saving" | "error", key?: string) => void} deps.onStatus   `key` names the text to show (ui/locales)
 * @param {(path: string, sha: string, date: Date) => void} deps.onSaved   a version of the open drawing was stored
 * @param {(path: string) => void} deps.onRetarget   the open drawing now lives at another path
 * @param {(err: Error) => void} deps.onError   a failure the screen must show (or a refused session)
 * @param {Pick<import("../ports/drafts.js").Drafts, "put" | "remove">} [deps.drafts]   where unstored edits wait on this device
 * @param {(doc: { path: string, sha: string }) => Promise<{ sha: string, json: string } | null | undefined>} [deps.latest]
 *   the stored version of a drawing that others may edit too, to merge with; nothing for any other drawing
 */
export function createSyncEngine({ storage, clock, editor, onStatus, onSaved, onRetarget, onError, drafts = NO_DRAFTS, latest = async () => null }) {
  let current = null; // the open drawing: { path, sha, json, fingerprint, dirty }
  let saveTimer = null;
  let draftTimer = null;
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
    markDirty();
  }

  function markDirty() {
    current.dirty = true;
    draftTimer ??= clock.setTimeout(writeDraft, DRAFT_DELAY);
    onStatus("dirty");
    clock.clearTimeout(saveTimer);
    saveTimer = clock.setTimeout(flush, SAVE_DELAY);
  }

  // Keeps the open drawing's unstored edits on the device. A failure never stops the save itself.
  function writeDraft() {
    clock.clearTimeout(draftTimer);
    draftTimer = null;
    if (!current || !editor.mounted || (!current.dirty && !current.writing)) return;
    drafts.put(current.path, current.sha, editor.serialize()).catch((err) => console.error(err));
  }

  // The storage now holds what was written. Edits made since keep a draft, based on the new version.
  function settleDraft(doc, writtenPath) {
    doc.writing = false;
    if (doc.path !== writtenPath || !doc.dirty) drafts.remove(writtenPath).catch((err) => console.error(err));
    if (doc.dirty) writeDraft();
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
    if (current?.dirty) throw new UserError("error.notSaved");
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
    if (sameDrawing(json, doc.json)) {
      settleDraft(doc, doc.path);
      return onStatus("saved");
    }
    doc.writing = true; // not stored until the storage answers
    onStatus("saving", "sync.saving");
    try {
      doc.sha = await storage.write(doc.path, json, doc.sha);
      doc.json = json;
      settleDraft(doc, doc.path);
      recordSave(doc);
    } catch (err) {
      if (!(err instanceof ConflictError)) return keepForRetry(doc, err);
      try {
        if (!(await saveMerged(doc))) await saveConflictCopy(doc, editor.serialize());
      } catch (failed) {
        keepForRetry(doc, failed);
      }
    }
  }

  // Takes `theirs` into the open drawing and makes it the version the next write replaces.
  function rebase(doc, theirs) {
    const mine = editor.serialize();
    const merged = mergeDrawings(doc.json, mine, theirs.json);
    if (merged === null) return false;
    if (merged !== mine) editor.applyDrawing(merged);
    doc.sha = theirs.sha;
    doc.json = theirs.json;
    return true;
  }

  // For a drawing others may edit too: merges what they stored and writes the result. False when it cannot.
  async function saveMerged(doc) {
    for (let tries = 0; tries < MERGE_TRIES; tries++) {
      const theirs = await latest(doc);
      if (!theirs || !rebase(doc, theirs)) return false;
      const json = editor.serialize();
      try {
        if (!sameDrawing(json, doc.json)) doc.sha = await storage.write(doc.path, json, doc.sha);
      } catch (err) {
        if (err instanceof ConflictError) continue;
        throw err;
      }
      doc.json = json;
      settleDraft(doc, doc.path);
      recordSave(doc);
      return true;
    }
    return false;
  }

  // Only call inside exclusive(). Shows what someone else stored, keeping the edits not saved yet.
  function absorb(theirs) {
    if (!current || !editor.mounted || theirs.sha === current.sha) return;
    if (rebase(current, theirs) && !sameDrawing(editor.serialize(), theirs.json)) markDirty();
  }

  // The file changed elsewhere (other device/tab): keep both versions, never overwrite.
  async function saveConflictCopy(doc, json) {
    try {
      const path = conflictPath(doc.path, clock.now());
      doc.sha = await storage.write(path, json, undefined, `conflict copy of ${doc.path}`);
      doc.json = json;
      const previous = doc.path;
      retarget(path);
      settleDraft(doc, previous);
      recordSave(doc);
      onStatus("error", "sync.conflict");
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
    doc.writing = false;
    writeDraft();
    if (err instanceof AuthError) return onError(err);
    console.error(err);
    onStatus("error", "sync.retry");
    saveTimer = clock.setTimeout(flush, RETRY_DELAY);
  }

  return {
    exclusive,
    open,
    close,
    noteChange,
    flush,
    writeDraft,
    saveBeforeOperation,
    absorb,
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
