// A space seen as a storage of drawings, so the save engine and the mirror work on it unchanged. Each
// document is sealed as { path, content }, or as { deleted: true } once removed, together with its id and
// version: the server never sees a name, cannot pass an old copy off as a newer one, and cannot remove a
// drawing by saying it is gone. A version id is "docId:version".
// No history, folders or multi-file changes here.
import { ConflictError } from "../ports/storage.js";
import { UserError } from "../domain/errors.js";
import { isSafeDrawingPath } from "../domain/paths.js";

const FIRST_DOC = "main"; // the drawing a share link opens

/**
 * @param {object} deps
 * @param {import("../ports/spaces.js").Spaces} deps.spaces
 * @param {import("../ports/cipher.js").Cipher} deps.cipher
 * @param {{ id: string, key: string, writeToken?: string, epoch?: number }} deps.space
 */
export function createSpaceStorage({ spaces, cipher, space, newId = () => crypto.randomUUID() }) {
  const docs = new Map(); // docId -> { version, path, content } or { version, deleted: true }
  let everUsed = false; // whether the space ever held a document: ids are not used twice

  const context = (docId, version) => `${space.id}/${docId}/${version}`;
  const sha = (docId, version) => `${docId}:${version}`;
  const parse = (id) => {
    const at = id.lastIndexOf(":");
    return { docId: id.slice(0, at), version: Number(id.slice(at + 1)) };
  };

  async function fetchDoc(docId) {
    const seen = docs.get(docId)?.version;
    const answer = await spaces.readDoc(space.id, docId, seen);
    if (!answer || answer.version < seen) return; // unchanged, or an older copy than the one already seen
    try {
      const { path, content, deleted } = JSON.parse(new TextDecoder().decode(await cipher.open(space.key, context(docId, answer.version), answer.bytes)));
      if (deleted === true) docs.set(docId, { version: answer.version, deleted });
      else if (typeof content === "string") docs.set(docId, { version: answer.version, path, content });
      else throw new SyntaxError("Not a drawing.");
    } catch (err) {
      // Anyone allowed to write could put anything here: one bad document does not hide the others.
      if (!(err instanceof SyntaxError || (err instanceof UserError && err.key === "error.cannotDecrypt"))) throw err;
      docs.delete(docId);
    }
  }

  /** `entries`: the drawings. `gone`: the version of each document proven removed. */
  async function list() {
    const meta = await spaces.describe(space.id);
    everUsed = meta.docs.length > 0;
    const stored = meta.docs.filter((d) => !d.deleted); // the server's word alone removes nothing
    for (const { docId, version } of stored) if (docs.get(docId)?.version !== version) await fetchDoc(docId);
    const known = stored.filter(({ docId }) => docs.has(docId)).map(({ docId }) => [docId, docs.get(docId)]);
    // Whoever may write to the space chose these paths: only plain drawing paths are listed.
    const entries = known
      .filter(([, doc]) => !doc.deleted && isSafeDrawingPath(doc.path))
      .map(([docId, doc]) => ({ path: doc.path, type: "blob", sha: sha(docId, doc.version) }));
    const gone = new Map(known.filter(([, doc]) => doc.deleted).map(([docId, doc]) => [docId, doc.version]));
    return { entries, gone, base: { commit: "", tree: "" }, complete: true, meta };
  }

  async function read(id) {
    const { docId, version } = parse(id);
    if (docs.get(docId)?.version !== version) await fetchDoc(docId);
    const doc = docs.get(docId);
    if (doc?.version !== version || doc.deleted) throw new ConflictError("That version is gone.");
    return doc.content;
  }

  // Seals `doc` as the version that follows `previous` (null: a new document).
  async function put(docId, previous, doc) {
    const version = (previous ?? 0) + 1;
    const sealed = await cipher.seal(space.key, context(docId, version), new TextEncoder().encode(JSON.stringify(doc)));
    // The server numbers versions the same way; if it does not, nothing sealed here would open again.
    if ((await spaces.writeDoc(space.id, docId, sealed, previous, space)) !== version) throw new UserError("error.shareUnavailable");
    docs.set(docId, { ...doc, version });
    everUsed = true;
    return sha(docId, version);
  }

  async function write(path, content, expected) {
    if (expected === undefined && [...docs.values()].some((d) => d.path === path)) throw new ConflictError("That name is taken.");
    const { docId, version } = expected === undefined ? { docId: everUsed || docs.size ? newId() : FIRST_DOC, version: null } : parse(expected);
    return put(docId, version, { path, content });
  }

  /** Replaces the document with a sealed deletion; resolves with its version id. */
  async function remove(path, expected) {
    const { docId, version } = parse(expected);
    return put(docId, version, { deleted: true });
  }

  return { list, read, write, remove };
}
