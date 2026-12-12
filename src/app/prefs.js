// What the person chose about their drawings (pinned ones for now): one small file in the drawings repository,
// so it follows them from one device to the next like the shape library does.
import { AuthError, ConflictError } from "../ports/storage.js";

export const PREFS_PATH = ".skizz/prefs.json";

export const SORTS = ["recent", "name"];

const clean = (stored) => ({
  pins: Array.isArray(stored?.pins) ? [...new Set(stored.pins.filter((p) => typeof p === "string"))] : [],
  sort: SORTS.includes(stored?.sort) ? stored.sort : "recent",
});

/**
 * @param {object} deps
 * @param {import("../ports/storage.js").Storage} deps.storage
 * @param {ReturnType<import("./sync-engine.js").createSyncEngine>} deps.engine
 * @param {(err: Error) => void} deps.onError
 */
export function createPrefs({ storage, engine, onError }) {
  let state = clean(null);
  let sha; // the stored version `state` was last in step with
  let loading = null;

  async function read() {
    const { entries } = await storage.list();
    sha = entries.find((e) => e.type === "blob" && e.path === PREFS_PATH)?.sha;
    return clean(sha ? JSON.parse(await storage.read(sha)) : null);
  }

  const write = async () => (sha = await storage.write(PREFS_PATH, JSON.stringify(state), sha, "update preferences"));

  // Another device wrote meanwhile: the same change is applied to what it wrote, so neither is lost.
  async function save(change) {
    try {
      await write();
    } catch (err) {
      if (!(err instanceof ConflictError)) throw err;
      state = change(await read());
      await write();
    }
  }

  return {
    /** Reads the stored preferences once per repository; the defaults when they cannot be read. */
    load() {
      loading ??= engine.exclusive(async () => (state = await read())).catch((err) => {
        loading = null;
        if (err instanceof AuthError) onError(err);
        else console.error(err);
        return state;
      });
      return loading;
    },

    isPinned: (path) => state.pins.includes(path),

    sort: () => state.sort,

    /** How the drawings are ordered; kept like the pins. */
    setSort(sort) {
      if (!SORTS.includes(sort)) return;
      const change = (s) => ({ ...s, sort });
      state = change(state);
      return engine.exclusive(() => save(change)).catch(onError);
    },

    /** Pins or unpins now on screen; the file follows. */
    setPinned(path, on) {
      const change = (s) => ({ ...s, pins: on ? [...new Set([...s.pins, path])] : s.pins.filter((p) => p !== path) });
      state = change(state);
      return engine.exclusive(() => save(change)).catch(onError);
    },

    /** Another repository is in use. */
    forget() {
      loading = null;
      sha = undefined;
      state = clean(null);
    },
  };
}
