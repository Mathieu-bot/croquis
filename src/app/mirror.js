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
 * @param {Record<string, { path: string, version: number, sha: string }>} deps.base   changed in place
 * @param {typeof import("../domain/merge.js").mergeDrawings} [deps.merge]   for a space people edit together: both
 *   sides' changes become one drawing instead of two copies
 * @returns {Promise<{ conflicts: number, written: string[] }>}   `written`: storage paths that changed
 */
export async function mirror({ space, storage, view, base, merge, now = () => new Date() }) {
  const result = { conflicts: 0, written: [] };
  const listing = await space.list();
  const here = await storage.list();
  // A partial listing would make missing files look deleted.
  if (!here.complete) throw new UserError("error.shareUnavailable");

  const docs = new Map(listing.entries.map((e) => {
    const at = e.sha.lastIndexOf(":");
    return [e.sha.slice(0, at), { version: Number(e.sha.slice(at + 1)), path: e.path }];
  }));
  const unreadable = new Set(listing.meta.docs.filter((d) => !d.deleted && !docs.has(d.docId)).map((d) => d.docId));
  const files = new Map(here.entries.filter((e) => e.type === "blob" && isDrawing(e.path)).map((e) => [e.path, e.sha]));

  const docSha = (docId) => `${docId}:${docs.get(docId).version}`;
  const readDoc = (docId) => space.read(docSha(docId));
  const track = (docId, path, version, sha) => (base[docId] = { path, version, sha });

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
    if (merge && base[docId]?.sha) {
      const merged = merge(await storage.read(base[docId].sha), mine, theirs);
      if (merged !== null) return keepMerged(docId, path, merged, mine, theirs);
    }
    const copy = conflictPath(path, now());
    const copySha = await writeFile(copy, mine, undefined);
    track(docId, path, docs.get(docId).version, await writeFile(path, theirs, files.get(path)));
    result.conflicts++;
    await writeDoc(view.toDoc(copy) ?? copy.slice(copy.lastIndexOf("/") + 1), mine, undefined, copy, copySha);
  }

  async function keepMerged(docId, path, merged, mine, theirs) {
    const sha = merged === mine ? files.get(path) : await writeFile(path, merged, files.get(path));
    if (merged === theirs) return track(docId, path, docs.get(docId).version, sha);
    await writeDoc(view.toDoc(path) ?? docs.get(docId).path, merged, docSha(docId), path, sha);
  }

  // A document this storage does not know yet.
  async function adopt(docId) {
    const doc = docs.get(docId);
    let path = view.toFile(doc.path);
    const text = await readDoc(docId);
    const taken = files.has(path);
    if (taken) {
      const tracked = Object.values(base).some((b) => b.path === path);
      // The same name made on both sides, apart: keep both.
      if (!tracked) return keepBoth(docId, path);
      path = conflictPath(path, now()); // two documents of the same name
    }
    const sha = await writeFile(path, text, undefined);
    track(docId, path, doc.version, sha);
    if (taken) await writeDoc(view.toDoc(path) ?? doc.path, text, docSha(docId), path, sha);
  }

  const steps = {
    forget: ({ docId }) => delete base[docId],
    pull: async ({ docId, path }) => track(docId, path, docs.get(docId).version, await writeFile(path, await readDoc(docId), files.get(path))),
    push: async ({ docId, path }) =>
      writeDoc(view.toDoc(path) ?? docs.get(docId).path, await storage.read(files.get(path)), docSha(docId), path, files.get(path)),
    both: ({ docId, path }) => keepBoth(docId, path),
    async recreate({ docId, path }) {
      delete base[docId];
      await writeDoc(view.toDoc(path) ?? path.slice(path.lastIndexOf("/") + 1), await storage.read(files.get(path)), undefined, path, files.get(path));
    },
    async deleteDoc({ docId, path }) {
      await space.remove(path, docSha(docId));
      delete base[docId];
    },
    async deleteFile({ docId, path }) {
      const fresh = await storage.list();
      if (fresh.entries.find((e) => e.path === path)?.sha !== files.get(path)) throw new ConflictError("Changed meanwhile.");
      await storage.apply([{ path, sha: null }], fresh.base, `delete ${path}`);
      files.delete(path);
      result.written.push(path);
      delete base[docId];
    },
    newDoc: ({ docId }) => base[docId] ?? adopt(docId),
    async newFile({ path }) {
      if (Object.values(base).some((b) => b.path === path)) return; // adopted above
      await writeDoc(view.toDoc(path), await storage.read(files.get(path)), undefined, path, files.get(path));
    },
  };

  for (const action of planSync(base, docs, unreadable, files, (path) => view.toDoc(path) !== null)) {
    try {
      await steps[action.type](action);
    } catch (err) {
      if (!(err instanceof ConflictError)) throw err; // changed under us: the next run sees it
    }
  }
  return result;
}
