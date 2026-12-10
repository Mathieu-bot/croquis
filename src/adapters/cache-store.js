// A device store in the browser's Cache Storage (implements src/ports/device-store.js).

const PREFIX = "skizz-offline:";
const urlOf = (key) => `/offline/${encodeURIComponent(key)}`; // a cache key only, never fetched

/** @param {string} repo   "owner/name": each repository keeps its own */
export function createCacheStore(repo, caches = globalThis.caches) {
  const open = () => caches.open(PREFIX + repo);
  return {
    get: async (key) => (await (await open()).match(urlOf(key)))?.text(),
    put: async (key, value) => (await open()).put(urlOf(key), new Response(value)),
    delete: async (key) => void (await (await open()).delete(urlOf(key))),
    async keys(prefix) {
      const requests = await (await open()).keys();
      return requests.map((r) => decodeURIComponent(new URL(r.url).pathname.slice("/offline/".length))).filter((k) => k.startsWith(prefix));
    },
  };
}

/** Forgets every repository's copies (sign-out). */
export async function clearCacheStores(caches = globalThis.caches) {
  const names = (await caches?.keys()) ?? [];
  await Promise.all(names.filter((n) => n.startsWith(PREFIX)).map((n) => caches.delete(n)));
}
