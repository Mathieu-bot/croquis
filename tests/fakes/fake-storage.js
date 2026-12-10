// In-memory storage that keeps the contract of src/ports/storage.js the way we read GitHub's guarantees
// (compare-and-swap writes, all-or-nothing changes on a known base). Tests use it to inject failures,
// simulate another device, and check that one tab never runs two storage operations at once.
import { AuthError, ConflictError } from "../../src/ports/storage.js";

export function createFakeStorage(initialFiles = {}) {
  const files = new Map(); // path -> { sha, text }
  const contents = new Map(); // sha -> text, every version ever stored (history)
  const logs = new Map(); // path -> versions, newest first
  const deleted = []; // { path, date, parent }, newest first
  const states = new Map(); // state id -> Map(path -> sha), kept before each deletion
  const failures = []; // queued failures for the next calls: "network" | "auth" | (() => void)
  const calls = [];
  let commit = 0;
  let nextSha = 0;
  let active = 0;
  let maxActive = 0;

  const store = (text) => {
    const sha = `v${++nextSha}`;
    contents.set(sha, text);
    return sha;
  };
  const record = (path, sha, previous = path) =>
    logs.set(path, [{ id: sha, path, date: new Date(2026, 11, 1, 0, 0, nextSha) }, ...(logs.get(previous) ?? [])]);
  for (const [path, text] of Object.entries(initialFiles)) {
    files.set(path, { sha: store(text), text });
    record(path, files.get(path).sha);
  }

  // Every operation goes through here: counts overlap and plays the next queued failure, if any.
  async function operation(name, run) {
    calls.push(name);
    active++;
    maxActive = Math.max(maxActive, active);
    try {
      await Promise.resolve(); // an operation always takes at least one tick, as a real request would
      const failure = failures.shift();
      if (failure === "network") throw new Error("Pas de connexion à GitHub : vérifie ton réseau.");
      if (failure === "auth") throw new AuthError("Jeton invalide ou expiré.");
      if (typeof failure === "function") failure();
      return run();
    } finally {
      active--;
    }
  }

  const folders = () => {
    const set = new Set();
    for (const path of files.keys()) {
      const parts = path.split("/");
      for (let i = 1; i < parts.length; i++) set.add(parts.slice(0, i).join("/"));
    }
    return [...set];
  };

  // What another device does: writes straight to the storage, with no check.
  function externalWrite(path, text) {
    files.set(path, { sha: store(text), text });
    record(path, files.get(path).sha);
    commit++;
  }

  const storage = {
    deletions: () => operation("deletions", () => [...deleted]),
    filesAt: (state, path) => operation("filesAt", () =>
      [...states.get(state)].filter(([p]) => p === path || p.startsWith(`${path}/`)).map(([p, sha]) => ({ path: p, sha }))),
    history: (path) => operation("history", () => logs.get(path) ?? []),
    readAt: ({ id }) => operation("readAt", () => contents.get(id)),

    list: () => operation("list", () => ({
      entries: [
        ...folders().map((path) => ({ path, type: "tree", sha: `t:${path}` })),
        ...[...files].map(([path, { sha }]) => ({ path, type: "blob", sha })),
      ],
      base: { commit: `c${commit}`, tree: `t${commit}` },
      complete: true,
    })),

    lastModified: (paths) => operation("lastModified", () => new Map()),

    read: (sha) => operation("read", () => {
      if (!contents.has(sha)) throw Object.assign(new Error("GitHub 404"), { status: 404 });
      return contents.get(sha);
    }),

    write: (path, text, expected, message) => operation("write", () => {
      if (files.get(path)?.sha !== expected) throw new ConflictError("Modifié ailleurs entre-temps.");
      const sha = store(text);
      files.set(path, { sha, text });
      record(path, sha);
      commit++;
      return sha;
    }),

    apply: (changes, base, message) => operation("apply", () => {
      if (base.commit !== `c${commit}`) throw new ConflictError("Modifié ailleurs entre-temps.");
      const before = new Map([...files].map(([path, file]) => [file.sha, path]));
      if (message?.startsWith("delete ")) {
        states.set(`c${commit}`, new Map([...files].map(([path, { sha }]) => [path, sha])));
        deleted.unshift({ path: message.slice("delete ".length), date: new Date(2026, 11, 1), parent: `c${commit}` });
      }
      for (const { path, sha } of changes) {
        if (sha === null) files.delete(path);
        else {
          files.set(path, { sha, text: contents.get(sha) });
          record(path, sha, before.get(sha) ?? path); // a move carries the history along
        }
      }
      commit++;
    }),
  };

  return {
    storage,
    externalWrite,
    /** Queue failures for the next operations, in order. */
    failNext: (...kinds) => failures.push(...kinds),
    clearFailures: () => failures.splice(0),
    textAt: (path) => files.get(path)?.text,
    paths: () => [...files.keys()].sort(),
    everStored: (text) => [...contents.values()].includes(text),
    get maxActive() { return maxActive; },
    get calls() { return calls; },
  };
}
