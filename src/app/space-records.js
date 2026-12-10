// The spaces this user shares, kept in their private repository so every device can update or revoke them.
// A record holds the space's key: it never goes anywhere else.
import { ConflictError } from "../ports/storage.js";

export const SPACES_PATH = ".skizz/spaces.json";

/** @param {{ storage: import("../ports/storage.js").Storage }} deps */
export function createSpaceRecords({ storage }) {
  let cached = null;

  async function read() {
    const { entries } = await storage.list();
    const sha = entries.find((e) => e.type === "blob" && e.path === SPACES_PATH)?.sha;
    return { sha, records: sha ? JSON.parse(await storage.read(sha)).spaces : [] };
  }

  const refresh = async () => (cached = (await read()).records);

  // `change` is applied to what is stored now, so another device's records are never overwritten.
  async function update(change, attempts = 3) {
    const { sha, records } = await read();
    const next = change(records);
    try {
      await storage.write(SPACES_PATH, JSON.stringify({ spaces: next }), sha, "update shared links");
    } catch (err) {
      if (err instanceof ConflictError && attempts > 1) return update(change, attempts - 1);
      throw err;
    }
    return (cached = next);
  }

  return {
    refresh,
    update,
    load: async () => cached ?? refresh(),
    /** What was last read, without asking the storage. */
    known: () => cached ?? [],
    forget: () => (cached = null),
  };
}
