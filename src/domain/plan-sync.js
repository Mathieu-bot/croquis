// What to do to bring a shared space and a storage of drawings to the same state (F7, F9): pure.
// `base` is their last common state, one entry per document: { path (in the storage), version, sha }, and
// `gone` once the document was removed, so that the space cannot bring it back.
// A side changed when it differs from base. Changed on one side: copied to the other. Changed on both:
// both are kept. A change wins over a deletion. A document the space merely stops showing, or shows older
// than before, changes nothing here: only a proven deletion removes a file.

/**
 * @param {Record<string, { path: string, version: number, sha: string, gone?: boolean }>} base   by document id
 * @param {Map<string, { version: number, path: string }>} docs   readable documents of the space
 * @param {Map<string, number>} gone   version of each document proven removed
 * @param {Map<string, string>} files   path -> version id, in the storage
 * @param {(path: string) => boolean} isShared   whether a file of the storage belongs in the space
 * @param {boolean} deletes   whether others may remove files here; if not, ours are written back
 * @returns {{ type: "pull"|"push"|"both"|"deleteFile"|"deleteDoc"|"forget"|"newDoc"|"newFile"|"recreate", docId?: string, path?: string }[]}
 */
export function planSync(base, docs, gone, files, isShared, deletes = true) {
  const actions = [];
  for (const [docId, known] of Object.entries(base)) {
    if (known.gone) continue;
    const doc = docs.get(docId);
    const version = doc?.version ?? gone.get(docId);
    const sha = files.get(known.path);
    const act = (type) => actions.push({ type, docId, path: known.path });
    // Version 0: never published, so there is nothing the space could be hiding.
    if (version === undefined) {
      if (!known.version && sha !== undefined) act("recreate");
    } else if (version < known.version || (!doc && version === known.version)) continue; // a deletion at our number is a fork
    else if (!doc && !deletes) {
      if (!isShared(known.path)) act("forget"); // the file stays, outside the space from now on
      else if (sha !== undefined) act("push");
    } else if (!doc) act(sha === undefined ? "forget" : sha === known.sha ? "deleteFile" : "recreate");
    else if (sha === undefined) act(doc.version === known.version ? "deleteDoc" : "pull");
    else if (doc.version !== known.version) act(sha === known.sha ? "pull" : "both");
    else if (sha !== known.sha) act("push");
  }
  const tracked = new Set(Object.values(base).filter((b) => !b.gone).map((b) => b.path));
  for (const docId of docs.keys()) if (!base[docId]) actions.push({ type: "newDoc", docId });
  for (const path of files.keys()) if (!tracked.has(path) && isShared(path)) actions.push({ type: "newFile", path });
  return actions;
}
