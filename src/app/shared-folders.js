// Shared folders (R9): in each member's storage an ordinary folder, kept alike through an encrypted space
// (F7). The owner invites with a link and can remove members, which changes the folder's key.
import { createSpaceStorage } from "./space-storage.js";
import { mirror } from "./mirror.js";
import { baseName, isInside, isSafeDrawingPath, validName, joinPath } from "../domain/paths.js";
import { UserError } from "../domain/errors.js";
import { ConflictError } from "../ports/storage.js";

export const IDENTITY_PATH = ".skizz/identity.json";
const SHARED = "shared"; // where joined folders land

const is = (err, key) => err instanceof UserError && err.key === key;

export function folderView(folder) {
  const prefix = `${folder}/`;
  return {
    toFile: (docPath) => prefix + docPath,
    toDoc: (file) => (file.startsWith(prefix) && isSafeDrawingPath(file.slice(prefix.length)) ? file.slice(prefix.length) : null),
  };
}

/**
 * @param {object} deps   as for createSharing (app/sharing.js)
 */
export function createSharedFolders({ storage, engine, spaces, cipher, records, bases, onPulled, onError }) {
  const stores = new Map(); // `${id}:${key}` -> the space as a storage, which keeps what it already read
  const refused = new Set(); // ids this account may no longer read, until the next visit
  const waiting = new Set(); // ids with a synchronisation already queued

  const folders = () => records.known().filter((r) => r.kind === "folder");
  const save = (record) => records.update((all) => [...all.filter((r) => r.id !== record.id), record]);
  const drop = async (id) => {
    await records.update((all) => all.filter((r) => r.id !== id));
    bases.drop(id);
  };
  const exists = async (path) => (await storage.list()).entries.some((e) => e.path === path);

  function storeOf(record, key = record.key) {
    const cacheKey = `${record.id}:${key}:${record.epoch}`;
    if (!stores.has(cacheKey)) stores.set(cacheKey, createSpaceStorage({ spaces, cipher, space: { id: record.id, key, epoch: record.epoch } }));
    return stores.get(cacheKey);
  }

  // The account's key pair, made once; a folder's new key is wrapped with its public half.
  async function identity() {
    const sha = (await storage.list()).entries.find((e) => e.path === IDENTITY_PATH)?.sha;
    if (sha) return JSON.parse(await storage.read(sha));
    const made = await cipher.newIdentity();
    try {
      await storage.write(IDENTITY_PATH, JSON.stringify(made), undefined, "create identity");
    } catch (err) {
      if (!(err instanceof ConflictError)) throw err;
      return identity(); // another device made it meanwhile
    }
    return made;
  }

  // A hidden file marks the folder as there: without it nothing is synchronised, so a folder that
  // vanished here never deletes anything for the others.
  const marker = (record) => `${record.path}/.keep`;

  async function keepMarker(path) {
    if (!(await exists(`${path}/.keep`))) await storage.write(`${path}/.keep`, "", undefined, `create folder ${path}`);
  }

  // The base follows the folder when it was renamed or moved.
  function loadBase(record) {
    const { prefix, docs = {} } = bases.load(record.id);
    if (!prefix || prefix === record.path) return docs;
    for (const entry of Object.values(docs)) entry.path = record.path + entry.path.slice(prefix.length);
    return docs;
  }

  // Seals again, with the new key, what the old one still opens. Only call inside the queue.
  async function rotate(record) {
    const meta = await spaces.describe(record.id);
    if (meta.epoch < record.epoch) {
      const wrappedKeys = {};
      for (const member of meta.members) wrappedKeys[member.id] = await cipher.wrapKey(member.publicKey, record.key);
      await spaces.update(record.id, { epoch: record.epoch, wrappedKeys, inviteToken: record.invite });
    }
    const before = storeOf(record, record.oldKey);
    const after = storeOf(record);
    for (const { path, sha } of (await before.list()).entries) await after.write(path, await before.read(sha), sha);
    const { oldKey, rotating, ...done } = record;
    await save(done);
  }

  // Only call inside the queue.
  async function synchronise(record) {
    if (record.rotating) return rotate(record);
    const meta = await spaces.describe(record.id);
    let current = record;
    if (meta.epoch > record.epoch) {
      if (!meta.wrappedKey) return; // not handed to us yet
      const key = await cipher.unwrapKey((await identity()).privateKey, meta.wrappedKey);
      current = { ...record, key, epoch: meta.epoch };
      await save(current);
    }
    if (!(await exists(marker(current)))) return;
    const base = loadBase(current);
    try {
      const { written } = await mirror({ space: storeOf(current), storage, view: folderView(current.path), base });
      if (written.length) onPulled(written);
    } finally {
      bases.save(current.id, { prefix: current.path, docs: base });
    }
  }

  // Only call inside the queue. A space that is gone or closed to us leaves the folder as an ordinary one.
  async function settle(record) {
    try {
      await synchronise(record);
    } catch (err) {
      if (is(err, "error.shareGone")) await drop(record.id);
      else if (is(err, "error.shareRefused")) refused.add(record.id);
      else throw err;
    }
  }

  function schedule(record) {
    if (waiting.has(record.id) || refused.has(record.id)) return;
    waiting.add(record.id);
    engine.exclusive(() => {
      waiting.delete(record.id);
      const latest = folders().find((r) => r.id === record.id);
      return latest && settle(latest);
    }).catch(onError);
  }

  const at = (path) => folders().find((r) => isInside(path, r.path));

  return {
    /** The shared folder that is `path` or holds it. */
    at,
    isShared: (path) => folders().some((r) => isInside(r.path, path) || isInside(path, r.path)),
    isRefused: (id) => refused.has(id),
    load: () => records.load(),

    /** The link that invites into an owned folder. The name stays in the fragment, never sent anywhere. */
    invitation: (record) => `${record.id}.${record.key}.${record.invite}.${encodeURIComponent(baseName(record.path))}`,

    /** Turns the folder at `path` into a shared one. */
    share(path) {
      return engine.exclusive(async () => {
        await engine.saveBeforeOperation();
        await records.refresh();
        if (folders().some((r) => isInside(path, r.path) || isInside(r.path, path))) throw new UserError("error.alreadyShared");
        const { publicKey } = await identity();
        const invite = cipher.newKey();
        const id = await spaces.create({ kind: "folder", mode: "edit", comments: "off", inviteToken: invite, publicKey });
        const record = { id, kind: "folder", key: cipher.newKey(), epoch: 1, path, owner: true, invite };
        await keepMarker(path);
        await save(record);
        await settle(record);
        return record;
      });
    },

    /** Joins with an invitation; resolves with the folder's path here. */
    join({ id, key, invite, name }) {
      return engine.exclusive(async () => {
        await engine.saveBeforeOperation();
        const known = (await records.refresh()).find((r) => r.id === id);
        if (known?.owner) return known.path;
        const { publicKey } = await identity();
        await spaces.join(id, invite, publicKey);
        const { epoch } = await spaces.describe(id);
        let path = known?.path ?? joinPath(SHARED, validName(name) ? name : SHARED);
        for (let n = 2; !known && (await storage.list()).entries.some((e) => isInside(e.path, path)); n++) {
          path = joinPath(SHARED, `${validName(name) ? name : SHARED} ${n}`);
        }
        const record = { id, kind: "folder", key, epoch, path, owner: false };
        refused.delete(id);
        await keepMarker(path);
        await save(record);
        await settle(record);
        return path;
      });
    },

    /** Who is in the folder: [{ id, login }]. */
    members: async (record) => (await spaces.describe(record.id)).members,

    // The removed member keeps their copy; nothing written from now on reaches them.
    remove(record, userId) {
      return engine.exclusive(async () => {
        await settle(record); // everything is here before the key changes
        const latest = folders().find((r) => r.id === record.id);
        await spaces.removeMember(latest.id, userId);
        const next = { ...latest, oldKey: latest.key, key: cipher.newKey(), epoch: latest.epoch + 1, invite: cipher.newKey(), rotating: true };
        await save(next);
        await rotate(next);
      });
    },

    /** The owner stops sharing; a member leaves. The folder and its drawings stay. */
    stop(record, userId) {
      return engine.exclusive(async () => {
        try {
          if (record.owner) await spaces.destroy(record.id);
          else if (userId !== undefined) await spaces.removeMember(record.id, userId);
        } catch (err) {
          if (!is(err, "error.shareGone") && !is(err, "error.shareRefused")) throw err;
        }
        await drop(record.id);
      });
    },

    /** The drawing at `path` was stored. */
    saved(path) {
      const record = at(path);
      if (record) schedule(record);
    },

    /** Brings both sides up to date. */
    async refresh() {
      await engine.exclusive(() => records.refresh());
      folders().forEach(schedule);
    },

    // The next two run inside the queue, as part of the move or deletion itself.

    async moved(from, to) {
      if (!(await records.load()).some((r) => r.kind === "folder" && isInside(r.path, from))) return;
      await records.update((all) => all.map((r) => (r.kind === "folder" && isInside(r.path, from) ? { ...r, path: to + r.path.slice(from.length) } : r)));
    },

    // Deleting a shared folder leaves it (or ends it for its owner): the others keep their drawings.
    async deleted(path, userId) {
      for (const record of (await records.load()).filter((r) => r.kind === "folder" && isInside(r.path, path))) {
        try {
          if (record.owner) await spaces.destroy(record.id);
          else await spaces.removeMember(record.id, await userId());
        } catch (err) {
          console.error(err); // the record goes anyway: nothing more is synchronised from here
        }
        await drop(record.id);
      }
    },

    forget() {
      records.forget();
      stores.clear();
      refused.clear();
    },
  };
}
