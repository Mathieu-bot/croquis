// A storage that keeps working without a network (D15): drawings read or written stay on the device, and
// what is written offline waits there, then is sent under the conflict rule (nothing is overwritten).
import { ConflictError } from "../ports/storage.js";
import { UserError } from "../domain/errors.js";
import { isDrawing } from "../domain/paths.js";
import { LIBRARY_PATH } from "./library.js";
import { recoverDrafts } from "./recover-drafts.js";

const LOCAL = "local:"; // the version id of a write not sent yet

const isOffline = (err) => err instanceof UserError && (err.key === "error.offline" || err.key === "error.serverOffline");

/**
 * Only drawings can be created and edited offline; folders, moves, deletions and the history need the network.
 * @param {object} deps
 * @param {import("../ports/storage.js").Storage} deps.remote
 * @param {import("../ports/device-store.js").DeviceStore} deps.store
 */
export function createOfflineStorage({ remote, store, newId = () => crypto.randomUUID() }) {
  const sentKey = (local) => `sent/${local}`; // the storage's id for a write sent since, known to every tab
  const pendingKey = (path) => `pending/${path}`;
  const parse = (text) => (text === undefined ? undefined : JSON.parse(text));
  const pendingAt = async (path) => parse(await store.get(pendingKey(path)));
  const allPending = async () => Promise.all((await store.keys("pending/")).map(async (k) => parse(await store.get(k))));
  const keptListing = async () => parse(await store.get("listing"));
  const log = (err) => console.error(err); // a copy not kept only costs offline access

  // The listing as this device knows it: the kept one, plus what waits to be sent.
  function withPending(listing, pending) {
    const waiting = new Map(pending.map((p) => [p.path, p.local]));
    const entries = listing.entries.filter((e) => !waiting.has(e.path));
    return { ...listing, entries: [...entries, ...[...waiting].map(([path, sha]) => ({ path, type: "blob", sha }))] };
  }

  // Keeps the stored listing true after a save, which lists nothing again.
  async function record(path, sha) {
    const listing = await keptListing();
    if (!listing) return;
    const entries = [...listing.entries.filter((e) => e.path !== path), { path, type: "blob", sha }];
    await store.put("listing", JSON.stringify({ ...listing, entries }));
  }

  // Sends what waits, as the drafts of a closed tab are saved. Returns how it went.
  async function sync() {
    const waiting = await allPending();
    if (!waiting.length) return { saved: 0, conflicts: 0 };
    const written = new Map();
    const outbox = {
      orphans: async () => waiting.map((p) => ({ id: p.path, path: p.path, sha: p.base, json: p.json, at: new Date(p.at) })),
      async discard(path) {
        const { local, json } = waiting.find((p) => p.path === path);
        // Sent now, or found already there: a write whose reply was lost is not written twice.
        let stored = written.get(path);
        if (!stored) {
          const at = (await remote.list()).entries.find((e) => e.path === path)?.sha;
          if (at && (await remote.read(at)) === json) stored = at;
        }
        if (stored) {
          await store.put(sentKey(local), stored);
          // What this device knows of the file must say so too, or the next save offline looks like a conflict.
          await store.put(`blob/${stored}`, json).then(() => record(path, stored)).catch(log);
        }
        const now = await pendingAt(path);
        if (now?.local === local) await store.delete(pendingKey(path));
        // Written again meanwhile (another tab): that version now builds on the one just sent.
        else if (now && stored) await store.put(pendingKey(path), JSON.stringify({ ...now, base: stored }));
      },
    };
    const storage = {
      ...remote,
      async write(path, text, expected, message) {
        const sha = await remote.write(path, text, expected, message);
        written.set(path, sha);
        await record(path, sha).catch(log);
        return sha;
      },
    };
    return recoverDrafts({ drafts: outbox, storage });
  }

  async function prune(entries, pending) {
    const used = new Set([...entries.map((e) => e.sha), ...pending.map((p) => p.local)]);
    for (const key of await store.keys("blob/")) if (!used.has(key.slice("blob/".length))) await store.delete(key);
    for (const key of await store.keys("sent/")) if (!used.has(await store.get(key))) await store.delete(key); // moved on since
  }

  let keeping = false;

  // Copies, one at a time, every listed drawing this device does not hold yet, so any of them opens offline.
  async function keepAll(entries) {
    if (keeping) return; // the next listing catches up
    keeping = true;
    try {
      const held = new Set(await store.keys("blob/"));
      for (const { type, path, sha } of entries) {
        if (type === "blob" && (isDrawing(path) || path === LIBRARY_PATH) && !held.has(`blob/${sha}`)) await read(sha);
      }
    } catch (err) {
      log(err); // offline, or refused: asked again with the next listing
    } finally {
      keeping = false;
    }
  }

  async function list() {
    try {
      await sync().catch((err) => {
        if (isOffline(err)) throw err;
        console.error(err); // what could not be sent keeps waiting; the listing still comes
      });
      const listing = await remote.list();
      const pending = await allPending();
      await store.put("listing", JSON.stringify(listing)).then(() => prune(listing.entries, pending)).catch(log);
      return withPending(listing, pending);
    } catch (err) {
      const kept = isOffline(err) && (await keptListing());
      if (!kept) throw err;
      return withPending(kept, await allPending());
    }
  }

  async function read(sha) {
    const kept = await store.get(`blob/${sha}`).catch(log);
    if (kept !== undefined) return kept;
    const text = await remote.read(sha);
    await store.put(`blob/${sha}`, text).catch(log);
    return text;
  }

  // The version `path` has here must be `expected`, as for the storage itself.
  async function keepForLater(path, text, expected, waiting) {
    const current = waiting ? waiting.local : (await keptListing())?.entries.find((e) => e.path === path)?.sha;
    if (current !== (waiting ? expected.given : expected.base)) throw new ConflictError("Changed on this device meanwhile.");
    const local = LOCAL + newId();
    await store.put(pendingKey(path), JSON.stringify({ path, base: expected.base, json: text, local, at: new Date() }));
    await store.put(`blob/${local}`, text);
    return local;
  }

  async function write(path, text, given, message) {
    const waiting = await pendingAt(path);
    const own = waiting && waiting.local === given;
    let base = given;
    if (given?.startsWith(LOCAL)) {
      if (own) base = waiting.base;
      else base = await store.get(sentKey(given));
      if (base === undefined && !own) throw new ConflictError("That version was sent as a copy.");
    }
    try {
      const sha = await remote.write(path, text, base, message);
      if (own) await store.delete(pendingKey(path));
      await store.put(`blob/${sha}`, text).then(() => record(path, sha)).catch(log);
      return sha;
    } catch (err) {
      if (!isOffline(err) || !isDrawing(path)) throw err;
      return keepForLater(path, text, { given, base }, waiting);
    }
  }

  return {
    ...remote,
    list,
    read,
    write,
    sync,
    /** The storage's id for a version made offline and sent since; any other id as it is. */
    resolve: async (id) => (id?.startsWith(LOCAL) ? ((await store.get(sentKey(id))) ?? id) : id),
    keepAll,
    /** How many drawings wait to be sent. */
    waiting: async () => (await store.keys("pending/")).length,
  };
}
