// A space seen as a storage of drawings, so the save engine and the mirror work on it unchanged. Each
// document is sealed as { path, content }: the server never sees a name. A version id is "docId:version".
// No history, folders or multi-file changes here.
import { ConflictError } from "../ports/storage.js";
import { isSafeDrawingPath } from "../domain/paths.js";

const FIRST_DOC = "main"; // the drawing a share link opens

/**
 * @param {object} deps
 * @param {import("../ports/spaces.js").Spaces} deps.spaces
 * @param {import("../ports/cipher.js").Cipher} deps.cipher
 * @param {{ id: string, key: string, writeToken?: string, epoch?: number }} deps.space
 */
export function createSpaceStorage({ spaces, cipher, space, newId = () => crypto.randomUUID() }) {
  const docs = new Map(); // docId -> { version, path, content }

  const context = (docId) => `${space.id}/${docId}`;
  const sha = (docId, version) => `${docId}:${version}`;
  const parse = (id) => {
    const at = id.lastIndexOf(":");
    return { docId: id.slice(0, at), version: Number(id.slice(at + 1)) };
  };

  async function fetchDoc(docId) {
    const answer = await spaces.readDoc(space.id, docId, docs.get(docId)?.version);
    if (!answer) return;
    const { path, content } = JSON.parse(new TextDecoder().decode(await cipher.open(space.key, context(docId), answer.bytes)));
    docs.set(docId, { version: answer.version, path, content });
  }

  async function list() {
    const meta = await spaces.describe(space.id);
    const live = meta.docs.filter((d) => !d.deleted);
    for (const { docId, version } of live) if (docs.get(docId)?.version !== version) await fetchDoc(docId);
    for (const docId of docs.keys()) if (!live.some((d) => d.docId === docId)) docs.delete(docId);
    // Whoever may write to the space chose these paths: only plain drawing paths are listed.
    const entries = [...docs]
      .filter(([, doc]) => isSafeDrawingPath(doc.path))
      .map(([docId, doc]) => ({ path: doc.path, type: "blob", sha: sha(docId, doc.version) }));
    return { entries, base: { commit: "", tree: "" }, complete: true, meta };
  }

  async function read(id) {
    const { docId, version } = parse(id);
    if (docs.get(docId)?.version !== version) await fetchDoc(docId);
    const doc = docs.get(docId);
    if (doc?.version !== version) throw new ConflictError("That version is gone.");
    return doc.content;
  }

  async function write(path, content, expected) {
    if (expected === undefined && [...docs.values()].some((d) => d.path === path)) throw new ConflictError("That name is taken.");
    const { docId, version } = expected === undefined ? { docId: docs.size ? newId() : FIRST_DOC, version: null } : parse(expected);
    const sealed = await cipher.seal(space.key, context(docId), new TextEncoder().encode(JSON.stringify({ path, content })));
    const next = await spaces.writeDoc(space.id, docId, sealed, version, space);
    docs.set(docId, { version: next, path, content });
    return sha(docId, next);
  }

  async function remove(path, expected) {
    const { docId, version } = parse(expected);
    await spaces.removeDoc(space.id, docId, version, space);
    docs.delete(docId);
  }

  return { list, read, write, remove };
}
