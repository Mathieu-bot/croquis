// Drawing previews kept in the browser's Cache Storage between visits, by blob sha: a stored version
// never changes, so neither does its preview. Cleared at sign-out.

const CACHE = "skizz-previews";
const EMPTY = ""; // a drawing with nothing visible: no preview, and nothing to render again
const keyOf = (sha) => `/previews/${sha}.svg`; // a cache key only, never fetched

/** @param {CacheStorage | undefined} [caches]   absent in contexts without Cache Storage: nothing is kept */
export function createPreviewCache(caches = globalThis.caches) {
  return {
    /** @returns {Promise<SVGSVGElement | null | undefined>}   undefined when not kept, null for an empty drawing */
    async get(sha) {
      const res = await (await caches?.open(CACHE))?.match(keyOf(sha));
      if (!res) return undefined;
      const text = await res.text();
      if (text === EMPTY) return null;
      return new DOMParser().parseFromString(text, "image/svg+xml").documentElement;
    },

    /** @param {SVGSVGElement | null} svg */
    async put(sha, svg) {
      await (await caches?.open(CACHE))?.put(keyOf(sha), new Response(svg ? svg.outerHTML : EMPTY, { headers: { "Content-Type": "image/svg+xml" } }));
    },

    clear: async () => caches?.delete(CACHE),
  };
}
