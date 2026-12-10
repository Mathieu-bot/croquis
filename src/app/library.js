// The shape library (R6): one file in the drawings repository, loaded with the editor, saved on change.
import { AuthError, ConflictError } from "../ports/storage.js";

export const LIBRARY_PATH = ".skizz/library.excalidrawlib";

const fileOf = (items) => JSON.stringify({ type: "excalidrawlib", version: 2, source: "skizz", libraryItems: items });
// What makes two libraries differ for us: which shapes they hold, not how the editor fills in their fields.
const signature = (items) => items.map((i) => `${i.id}:${i.name ?? ""}:${i.elements?.length}`).sort().join();

/**
 * @param {object} deps
 * @param {import("../ports/storage.js").Storage} deps.storage
 * @param {ReturnType<import("./sync-engine.js").createSyncEngine>} deps.engine
 * @param {(err: Error) => void} deps.onError
 */
export function createLibrary({ storage, engine, onError }) {
  let loading = null; // the items as stored, once asked for
  let sha; // the version they came from
  let stored = ""; // their signature
  let known = []; // their ids, to tell a shape removed here from one added elsewhere

  async function read() {
    const { entries } = await storage.list();
    sha = entries.find((e) => e.type === "blob" && e.path === LIBRARY_PATH)?.sha;
    const items = sha ? (JSON.parse(await storage.read(sha)).libraryItems ?? []) : [];
    remember(items);
    return items;
  }

  async function write(items) {
    sha = await storage.write(LIBRARY_PATH, fileOf(items), sha, "update library");
    remember(items);
  }

  function remember(items) {
    stored = signature(items);
    known = items.map((i) => i.id);
  }

  // Another device changed the library meanwhile: its new shapes are kept, and what was removed here stays removed.
  async function save(items) {
    try {
      await write(items);
    } catch (err) {
      if (!(err instanceof ConflictError)) throw err;
      const mine = new Set(items.map((i) => i.id));
      const removed = new Set(known.filter((id) => !mine.has(id)));
      await write([...items, ...(await read()).filter((i) => !mine.has(i.id) && !removed.has(i.id))]);
    }
  }

  /** The editor's library now holds `items`. */
  function changed(items) {
    if (signature(items) === stored) return;
    loading = Promise.resolve(items); // the next drawing opens with them
    engine.exclusive(() => save(items)).catch(onError);
  }

  return {
    changed,
    /** Adds a downloaded library's shapes; returns the whole library. */
    async add(items) {
      const current = await this.load();
      const have = new Set(current.map((i) => i.id));
      const all = [...current, ...items.filter((i) => !have.has(i.id))];
      changed(all);
      return all;
    },
    /** The stored shapes, asked for once per repository; [] when they cannot be read. */
    load() {
      loading ??= engine.exclusive(read).catch((err) => {
        loading = null; // asked again with the next drawing
        if (err instanceof AuthError) onError(err);
        else console.error(err);
        return [];
      });
      return loading;
    },
    /** Another repository is in use. */
    forget() {
      loading = null;
      sha = undefined;
      stored = "";
      known = [];
    },
  };
}
