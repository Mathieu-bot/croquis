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
  let kept = []; // the items as last read or written
  let held = new Set(); // the ids this editor was given or reported: one missing next time was removed here
  const removed = new Set(); // removed here and not written yet
  let latest = null; // the editor's last word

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
    kept = items;
  }

  // What is stored and was never removed here stays, even unknown to this editor: another device added it.
  async function save(items) {
    const mine = new Set(items.map((i) => i.id));
    const gone = [...removed];
    const merged = () => [...items, ...kept.filter((i) => !mine.has(i.id) && !gone.includes(i.id))];
    try {
      if (signature(merged()) !== stored) await write(merged());
    } catch (err) {
      if (!(err instanceof ConflictError)) throw err;
      await read();
      await write(merged());
    }
    if (latest !== items) return; // a later save still needs to know what was removed
    for (const id of gone) removed.delete(id);
    loading = Promise.resolve(kept); // the next drawing opens with all of them
  }

  /** The editor's library now holds `items`. */
  function changed(items) {
    const now = new Set(items.map((i) => i.id));
    for (const id of held) if (!now.has(id)) removed.add(id);
    for (const id of now) removed.delete(id);
    held = now;
    latest = items;
    if (!removed.size && signature(items) === stored) return;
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
      return loading.then((items) => {
        held = new Set(items.map((i) => i.id));
        return items;
      });
    },
    /** Another repository is in use. */
    forget() {
      loading = null;
      sha = undefined;
      stored = "";
      kept = [];
      held = new Set();
      removed.clear();
      latest = null;
    },
  };
}

/**
 * A visitor's own library: only when they are signed in and their drawings repository is known on this
 * device. Never opens or creates a repository: a share or live link must not set one up.
 */
export function createVisitorLibrary({ signedIn, remembered, storage, onError }) {
  if (!signedIn || !remembered || !storage) return undefined;
  const library = createLibrary({ storage, engine: { exclusive: (run) => run() }, onError });
  return { load: () => library.load(), changed: (items) => library.changed(items) };
}
