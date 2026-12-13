// Saves the drafts left by tabs that are gone (closed, crashed, or offline when they closed), under the
// conflict rule: nothing stored is ever overwritten (F2, F5).
import { conflictPath } from "../domain/paths.js";

/**
 * Only call inside the sync engine's queue. A failure (no network) keeps the remaining drafts for later.
 * @param {object} deps
 * @param {import("../ports/drafts.js").Drafts} deps.drafts
 * @param {import("../ports/storage.js").Storage} deps.storage
 * @returns {Promise<{ saved: number, conflicts: number }>}
 */
export async function recoverDrafts({ drafts, storage }) {
  const result = { saved: 0, conflicts: 0 };
  for (const draft of await drafts.orphans()) {
    const { entries } = await storage.list();
    const versionOf = (path) => entries.find((e) => e.type === "blob" && e.path === path)?.sha;
    const copy = conflictPath(draft.path, draft.at);
    if (!(await holds(storage, [versionOf(draft.path), versionOf(copy)], draft.json))) {
      const base = (await storage.resolve?.(draft.sha)) ?? draft.sha; // a draft may name a write made offline
      const unchanged = versionOf(draft.path) === base;
      const path = unchanged ? draft.path : copy;
      await storage.write(path, draft.json, unchanged ? base : undefined, `recover ${draft.path}`);
      result[unchanged ? "saved" : "conflicts"]++;
    }
    await drafts.discard(draft.id);
  }
  return result;
}

// Whether one of these stored versions already has this content (a save whose reply was lost).
async function holds(storage, versions, json) {
  for (const sha of versions) if (sha && (await storage.read(sha)) === json) return true;
  return false;
}
