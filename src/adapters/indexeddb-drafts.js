// Drafts in IndexedDB (implements src/ports/drafts.js). Each tab holds a Web Lock while it lives, so a
// tab's draft is taken for an orphan only once that tab is gone.

const DB = "skizz-drafts";
const STORE = "drafts";
// How long to wait for a tab's lock: right after a reload, the browser has not released the old one yet.
const LOCK_WAIT = 1000;

const lockOf = (tab) => `skizz-tab:${tab}`;

// Whether the tab that wrote a draft is gone: its lock can be taken.
const isGone = async (tab) =>
  !navigator.locks || navigator.locks.request(lockOf(tab), { signal: AbortSignal.timeout(LOCK_WAIT) }, () => true).catch(() => false);

const done = (request) =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

/** @param {{ repo: () => string | null }} deps   "owner/name" of the repository in use */
export function createIndexedDbDrafts({ repo }) {
  const tab = crypto.randomUUID();
  navigator.locks?.request(lockOf(tab), () => new Promise(() => {})); // held until the tab closes
  let opening = null;

  function open() {
    const request = indexedDB.open(DB, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: "id" });
    return done(request);
  }

  async function store(mode) {
    opening ??= open().catch((err) => {
      opening = null;
      throw err;
    });
    return (await opening).transaction(STORE, mode).objectStore(STORE);
  }

  const idOf = (path) => `${tab}\n${repo()}\n${path}`;

  return {
    async put(path, sha, json) {
      const draft = { id: idOf(path), tab, repo: repo(), path, sha, json, at: new Date() };
      await done((await store("readwrite")).put(draft));
    },
    async remove(path) {
      await done((await store("readwrite")).delete(idOf(path)));
    },
    async orphans() {
      const all = await done((await store("readonly")).getAll());
      const others = all.filter((d) => d.repo === repo() && d.tab !== tab);
      const gone = new Map(await Promise.all([...new Set(others.map((d) => d.tab))].map(async (id) => [id, await isGone(id)])));
      return others.filter((d) => gone.get(d.tab));
    },
    async discard(id) {
      await done((await store("readwrite")).delete(id));
    },
  };
}
