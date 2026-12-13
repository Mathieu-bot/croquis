// Applies planSync between a space and the user's storage, with conditional writes only. `base` is updated
// after each step that succeeded, so an interrupted run is finished by the next one. Run it inside the
// sync engine's queue.
import { planSync } from "../domain/plan-sync.js";
import { conflictPath, isDrawing } from "../domain/paths.js";
import { ConflictError } from "../ports/storage.js";
import { UserError } from "../domain/errors.js";

/**
 * How storage paths and document paths correspond.
 * @typedef {{ toFile: (docPath: string) => string, toDoc: (path: string) => string | null }} View
 *   `toDoc` is null for a file that does not belong in the space unless it is already tracked.
 *
 * @param {object} deps
 * @param {ReturnType<import("./space-storage.js").createSpaceStorage>} deps.space
 * @param {import("../ports/storage.js").Storage} deps.storage
 * @param {View} deps.view
 * @param {Record<string, { path: string, version: number, sha: string, gone?: boolean }>} deps.base   changed in place
 * @param {boolean} [deps.deletes]   false: a deletion in the space never removes a file
 * @param {boolean} [deps.oneWay]   only the storage's owner writes the space: it is brought up to date, never read back
 * @returns {Promise<{ conflicts: number, written: string[], missing: string[] }>}
 *   `written`: storage paths that changed; `missing`: documents the space should show but does not
 */
export async function mirror({ space, storage, view, base, deletes = true, oneWay = false, now = () => new Date() }) {
  const result = { conflicts: 0, written: [], missing: [] };
  const listing = await space.list();
  const here = await storage.list();
  // A partial listing would make missing files look deleted.
  if (!here.complete) throw new UserError("error.shareUnavailable");

  const docs = new Map(listing.entries.map((e) => {
    const at = e.sha.lastIndexOf(":");
    return [e.sha.slice(0, at), { version: Number(e.sha.slice(at + 1)), path: e.path }];
  }));
  const { gone } = listing;
  result.missing = Object.keys(base).filter((id) => base[id].version && !base[id].gone && !docs.has(id) && !gone.has(id));
  const files = new Map(here.entries.filter((e) => e.type === "blob" && isDrawing(e.path)).map((e) => [e.path, e.sha]));

  // Remembered even when never seen alive: an older copy served later must not count as new.
  for (const [docId, version] of gone) base[docId] ??= { path: "", version, gone: true };
  const versionOf = (docId) => docs.get(docId)?.version ?? gone.get(docId);
  const docSha = (docId) => `${docId}:${versionOf(docId)}`;
  const readDoc = (docId) => space.read(docSha(docId));
  const track = (docId, path, version, sha) => (base[docId] = { path, version, sha });
  const retire = (docId, version) => (base[docId] = { ...base[docId], version, gone: true });
  const isTracked = (path) => Object.values(base).some((b) => !b.gone && b.path === path);

  async function writeFile(path, text, expected) {
    const sha = await storage.write(path, text, expected, `sync ${path}`);
    files.set(path, sha);
    result.written.push(path);
    return sha;
  }

  async function writeDoc(docPath, text, expected, path, sha) {
    const id = await space.write(docPath, text, expected);
    const at = id.lastIndexOf(":");
    track(id.slice(0, at), path, Number(id.slice(at + 1)), sha);
  }

  // The space's version takes the name (it was accepted first); the local one is kept beside it, on both sides.
  async function keepBoth(docId, path) {
    const mine = await storage.read(files.get(path));
    const theirs = await readDoc(docId);
    if (mine === theirs) return track(docId, path, docs.get(docId).version, files.get(path));
    // Only this side can have changed: the space has no other writer, or its version moved with the same content
    // (a new key seals everything again).
    const seen = base[docId]?.sha;
    if (oneWay || (seen && (await storage.read(seen).catch(() => null)) === theirs)) {
      return writeDoc(view.toDoc(path) ?? docs.get(docId).path, mine, docSha(docId), path, files.get(path));
    }
    const copy = conflictPath(path, now());
    const copySha = await writeFile(copy, mine, undefined);
    track(docId, path, docs.get(docId).version, await writeFile(path, theirs, files.get(path)));
    result.conflicts++;
    // Noted until the space has it: a sending that fails is taken up by the next run, even for a file the view hides.
    track(`new:${copy}`, copy, 0, copySha);
    await writeDoc(view.toDoc(copy) ?? copy.slice(copy.lastIndexOf("/") + 1), mine, undefined, copy, copySha);
    delete base[`new:${copy}`];
  }

  // A document this storage does not know yet.
  async function adopt(docId) {
    const doc = docs.get(docId);
    let path = view.toFile(doc.path);
    const text = await readDoc(docId);
    const taken = files.has(path);
    if (taken) {
      // The same name made on both sides, apart: keep both.
      if (!isTracked(path)) return keepBoth(docId, path);
      path = conflictPath(path, now()); // two documents of the same name
    }
    const sha = await writeFile(path, text, undefined);
    track(docId, path, doc.version, sha);
    if (taken) await writeDoc(view.toDoc(path) ?? doc.path, text, docSha(docId), path, sha);
  }

  const steps = {
    forget: ({ docId }) => retire(docId, versionOf(docId)),
    pull: async ({ docId, path }) =>
      oneWay && files.has(path) ? keepBoth(docId, path) : track(docId, path, docs.get(docId).version, await writeFile(path, await readDoc(docId), files.get(path))),
    push: async ({ docId, path }) =>
      writeDoc(view.toDoc(path) ?? docs.get(docId)?.path, await storage.read(files.get(path)), docSha(docId), path, files.get(path)),
    both: ({ docId, path }) => keepBoth(docId, path),
    async recreate({ docId, path }) {
      const name = view.toDoc(path) ?? path.slice(path.lastIndexOf("/") + 1);
      const waiting = docId.startsWith("new:"); // a conflict copy still to be sent
      if (waiting && [...docs.values()].some((d) => d.path === name)) return void delete base[docId]; // only the reply was lost
      if (base[docId].version) retire(docId, versionOf(docId));
      else if (!waiting) delete base[docId];
      await writeDoc(name, await storage.read(files.get(path)), undefined, path, files.get(path));
      if (waiting) delete base[docId];
    },
    async deleteDoc({ docId, path }) {
      const removed = await space.remove(path, docSha(docId));
      retire(docId, Number(removed.slice(removed.lastIndexOf(":") + 1)));
    },
    async deleteFile({ docId, path }) {
      const fresh = await storage.list();
      if (fresh.entries.find((e) => e.path === path)?.sha !== files.get(path)) throw new ConflictError("Changed meanwhile.");
      await storage.apply([{ path, sha: null }], fresh.base, `delete ${path}`);
      files.delete(path);
      result.written.push(path);
      retire(docId, versionOf(docId));
    },
    newDoc: ({ docId }) => oneWay || (base[docId] ?? adopt(docId)),
    async newFile({ path }) {
      if (isTracked(path)) return; // adopted above
      await writeDoc(view.toDoc(path), await storage.read(files.get(path)), undefined, path, files.get(path));
    },
  };

  // A copy still to be sent whose file is gone is forgotten: a file restored later is not sent on its own.
  for (const id of Object.keys(base)) if (id.startsWith("new:") && !files.has(base[id].path)) delete base[id];

  let refused = null; // a waiting copy the space will not take (full, too large) must not hold back the rest
  for (const action of planSync(base, docs, gone, files, (path) => view.toDoc(path) !== null, deletes)) {
    try {
      await steps[action.type](action);
    } catch (err) {
      if (err instanceof ConflictError) continue; // changed under us: the next run sees it
      if (!action.docId?.startsWith("new:")) throw err;
      refused = err;
    }
  }
  if (refused) throw refused;
  return result;
}
