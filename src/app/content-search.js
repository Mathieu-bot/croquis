// Search only device-held versions. This store and its indexes are erased at sign-out.
import { textsOf, matches } from "../domain/text-index.js";
import { matchesSearch } from "../domain/listing.js";

export function createContentSearch({ store }) {
  const known = new Map(); // sha -> index, so typing does not reread the cache for every drawing
  async function indexOf(sha) {
    if (known.has(sha)) return known.get(sha);
    const key = `text-index/${sha}`;
    const kept = await store.get(key);
    if (kept !== undefined) {
      known.set(sha, kept);
      return kept;
    }
    const json = await store.get(`blob/${sha}`);
    if (json === undefined) return "";
    const index = textsOf(json);
    await store.put(key, index).catch(() => {}); // A full cache must not hide a readable drawing.
    known.set(sha, index);
    return index;
  }

  return {
    async search(drawings, query) {
      if (!query.trim()) return drawings;
      const names = [], content = [];
      for (const drawing of drawings) {
        if (matchesSearch(drawing, query)) names.push(drawing);
        else {
          try {
            if (matches(await indexOf(drawing.sha), query)) content.push(drawing);
          } catch { /* Unreadable drawings or unavailable device storage cost only a content result. */ }
        }
      }
      return [...names, ...content];
    },
  };
}
