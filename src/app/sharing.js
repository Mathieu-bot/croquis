// The owner's side of share links (R7): creating and revoking them, and keeping the shared copy and the
// drawing alike. A publication runs in the sync engine's queue and never makes a save fail.
import { createSpaceStorage } from "./space-storage.js";
import { mirror } from "./mirror.js";
import { EXT, baseName, drawingName, folderOf, joinPath, isInside } from "../domain/paths.js";
import { UserError } from "../domain/errors.js";

const MAIN = "main"; // the document a link opens

const isGone = (err) => err instanceof UserError && err.key === "error.shareGone";

/**
 * How one shared drawing and its documents correspond. A guest never chooses where a file goes: their
 * conflict copies land beside the drawing, under a conflict name.
 */
export function shareView(path) {
  const dir = folderOf(path);
  const name = baseName(path);
  const copy = `${drawingName(path)} (conflit`;
  return {
    toFile: (docPath) => {
      const wanted = baseName(docPath);
      return joinPath(dir, wanted === name || wanted.startsWith(copy) ? wanted : `${copy})${EXT}`);
    },
    toDoc: (file) => (file === path ? name : null),
  };
}

/**
 * @param {object} deps
 * @param {import("../ports/storage.js").Storage} deps.storage
 * @param {ReturnType<import("./sync-engine.js").createSyncEngine>} deps.engine
 * @param {import("../ports/spaces.js").Spaces} deps.spaces
 * @param {import("../ports/cipher.js").Cipher} deps.cipher
 * @param {ReturnType<import("./space-records.js").createSpaceRecords>} deps.records
 * @param {{ load: (id: string) => object, save: (id: string, base: object) => void, drop: (id: string) => void }} deps.bases
 *   the last common state of each space, on this device (losing it only costs one comparison)
 * @param {(paths: string[]) => void} deps.onPulled   drawings that changed in storage
 * @param {(err: Error) => void} deps.onError
 * @param {() => number} [deps.now]   the clock that says whether a link expired
 */
export function createSharing({ storage, engine, spaces, cipher, records, bases, onPulled, onError, now = Date.now }) {
  const waiting = new Set(); // ids with a publication already queued
  const starting = new Map(); // drawings whose notes space is being made

  const shares = () => records.known().filter((r) => r.kind === "share" && !r.revoked);
  const expired = (record) => record.expiresAt != null && record.expiresAt <= now();
  const activeShares = () => shares().filter((r) => !expired(r));
  const notesOf = (path) => records.known().find((r) => r.kind === "notes" && r.path === path);
  const drop = async (id) => {
    await records.update((all) => all.filter((r) => r.id !== id));
    bases.drop(id);
  };

  // Before a move, a deletion or a restore: another device may have made a link since this one last looked.
  const latest = () => records.refresh().catch(() => records.known());

  // Only call inside the queue.
  async function publish(record) {
    const base = bases.load(record.id);
    // The shared document is tied to this file whatever was done to it: nothing a guest or the server does
    // removes the file (deletes: false), and a missing file is brought back from it.
    const known = base[MAIN];
    const { entries } = await storage.list();
    const present = entries.some((e) => e.path === record.path);
    base[MAIN] = known && present ? { ...known, path: record.path } : { path: record.path, version: 0, sha: "" };
    try {
      const space = createSpaceStorage({ spaces, cipher, space: record });
      // Only the owner writes to a view-only link, from this storage: its copy is never newer than the drawing.
      const { written, missing } = await mirror({ space, storage, view: shareView(record.path), base, deletes: false, oneWay: record.mode === "read" });
      if (written.length) onPulled(written);
      if (missing.includes(MAIN)) throw new UserError("error.shareUnavailable"); // the link opens nothing
    } finally {
      bases.save(record.id, base);
    }
  }

  // Only call inside the queue.
  async function settle(record) {
    try {
      if (record.revoked) {
        await spaces.destroy(record.id);
        await drop(record.id);
      } else if (!expired(record)) await publish(record);
    } catch (err) {
      if (!isGone(err)) throw err;
      await drop(record.id); // revoked from another device
    }
  }

  function schedule(record) {
    if (waiting.has(record.id)) return; // the queued one will carry this change too
    waiting.add(record.id);
    engine.exclusive(() => {
      waiting.delete(record.id);
      return settle(record);
    }).catch(onError);
  }

  // Whether guests wrote to an editable space since the last common state.
  async function changedThere(record) {
    const base = bases.load(record.id);
    const { docs } = await spaces.describe(record.id);
    return docs.some((d) => base[d.docId]?.version !== d.version);
  }

  return {
    /** Every share link of a drawing still listed, expired ones included so the owner sees them and removes them. */
    links: (path) => shares().filter((r) => r.path === path),
    /** The private notes space of a drawing, if it has one already. */
    notes: notesOf,
    /** Every space the comments of a drawing live in: its links that still work, and its notes. */
    commentSpaces: (path) => [...activeShares().filter((r) => r.path === path), ...[notesOf(path)].filter(Boolean)],

    /** The notes space of a drawing, made on the first call: comments for its owner alone, with no drawing published. */
    startNotes(path) {
      if (!starting.has(path)) {
        starting.set(path, engine.exclusive(async () => {
          await records.load();
          if (notesOf(path)) return notesOf(path);
          const { id } = await spaces.create({ kind: "notes", mode: "read", comments: "signed-in" });
          const record = { id, kind: "notes", key: cipher.newKey(), mode: "read", comments: "signed-in", path };
          try {
            await records.update((all) => (all.some((r) => r.kind === "notes" && r.path === path) ? all : [...all, record])); // another device may have been first
          } catch (err) {
            await spaces.destroy(id).catch(() => {});
            throw err;
          }
          const kept = notesOf(path);
          if (kept.id !== id) await spaces.destroy(id).catch(() => {});
          return kept;
        }).finally(() => starting.delete(path)));
      }
      return starting.get(path);
    },

    isShared: (path) => activeShares().some((r) => isInside(r.path, path)),
    load: () => records.load(),

    /** Shares `path`; resolves with the new record. Nothing stays on the server if publishing fails. */
    create(path, { mode, comments = "off", expiresIn }) {
      return engine.exclusive(async () => {
        await engine.saveBeforeOperation();
        const key = cipher.newKey();
        const writeToken = mode === "edit" ? await cipher.tokenFor(key, "write") : undefined;
        const { id, expiresAt } = await spaces.create({ kind: "share", mode, comments, writeToken, ...(expiresIn !== undefined && { expiresIn }) });
        const record = { id, kind: "share", key, mode, comments, path, ...(expiresAt !== null && { expiresAt }), ...(writeToken && { writeToken }) };
        try {
          await publish(record);
          await records.update((all) => [...all, record]);
        } catch (err) {
          await spaces.destroy(id).catch(() => {});
          bases.drop(id);
          throw err;
        }
        return record;
      });
    },

    revoke(id) {
      return engine.exclusive(async () => {
        try {
          await spaces.destroy(id);
        } catch (err) {
          if (!isGone(err)) throw err;
        }
        await drop(id);
      });
    },

    /** The drawing at `path` was stored: its shared copies follow. */
    saved(path) {
      for (const record of activeShares()) if (record.path === path) schedule(record);
    },

    /** These drawings were written without the editor: a link made elsewhere since must follow too. */
    async restored(paths) {
      await latest();
      paths.forEach((path) => this.saved(path));
    },

    // Brings in what happened elsewhere. `all`: every link (at start-up); else only those guests may write to.
    async refresh({ all = false } = {}) {
      await engine.exclusive(() => records.refresh());
      for (const record of records.known()) {
        if (record.kind !== "share") continue;
        if (!record.revoked && expired(record)) continue; // nothing more is published or checked for an expired link
        try {
          if (all || record.revoked || (record.mode === "edit" && (await changedThere(record)))) schedule(record);
        } catch (err) {
          if (isGone(err)) schedule(record);
          else onError(err);
        }
      }
    },

    // The next two run inside the queue, as part of the move or deletion itself.

    async moved(from, to) {
      const follows = (r) => (r.kind === "share" || r.kind === "notes") && isInside(r.path, from);
      if (!(await latest()).some(follows)) return;
      await records.update((all) => all.map((r) => (follows(r) ? { ...r, path: to + r.path.slice(from.length) } : r)));
    },

    async deleted(path) {
      const doomed = (await latest()).filter((r) => (r.kind === "share" || r.kind === "notes") && isInside(r.path, path));
      for (const record of doomed) {
        try {
          await spaces.destroy(record.id);
          await drop(record.id);
        } catch (err) {
          if (isGone(err)) await drop(record.id);
          // Revoked as soon as the server answers again; never published meanwhile.
          else await records.update((all) => all.map((r) => (r.id === record.id ? { ...r, revoked: true } : r)));
        }
      }
    },

    forget: () => records.forget(),
  };
}
