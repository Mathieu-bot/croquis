// What to do to bring a shared space and a storage of drawings to the same state (F7, F9): pure.
// `base` is their last common state, one entry per document: { path (in the storage), version, sha }.
// A side changed when it differs from base. Changed on one side: copied to the other. Changed on both:
// both are kept. A change wins over a deletion.

/**
 * @param {Record<string, { path: string, version: number, sha: string }>} base   by document id
 * @param {Map<string, { version: number, path: string }>} docs   readable documents of the space
 * @param {Set<string>} unreadable   documents that exist but cannot be read: left alone
 * @param {Map<string, string>} files   path -> version id, in the storage
 * @param {(path: string) => boolean} isShared   whether an untracked file belongs in the space
 * @returns {{ type: "pull"|"push"|"both"|"deleteFile"|"deleteDoc"|"forget"|"newDoc"|"newFile"|"recreate", docId?: string, path?: string }[]}
 */
export function planSync(base, docs, unreadable, files, isShared) {
  const actions = [];
  for (const [docId, known] of Object.entries(base)) {
    if (unreadable.has(docId)) continue;
    const doc = docs.get(docId);
    const sha = files.get(known.path);
    const act = (type) => actions.push({ type, docId, path: known.path });
    if (!doc && sha === undefined) act("forget");
    else if (!doc) act(sha === known.sha ? "deleteFile" : "recreate");
    else if (sha === undefined) act(doc.version === known.version ? "deleteDoc" : "pull");
    else if (doc.version !== known.version) act(sha === known.sha ? "pull" : "both");
    else if (sha !== known.sha) act("push");
  }
  const tracked = new Set(Object.values(base).map((b) => b.path));
  for (const docId of docs.keys()) if (!base[docId]) actions.push({ type: "newDoc", docId });
  for (const path of files.keys()) if (!tracked.has(path) && isShared(path)) actions.push({ type: "newFile", path });
  return actions;
}
