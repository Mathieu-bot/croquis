// In-memory drafts (src/ports/drafts.js): `kept` is this tab's, `left` those of closed tabs.
export function createFakeDrafts(left = []) {
  const kept = new Map();
  let orphans = left.map((draft, i) => ({ id: String(i), at: new Date(2026, 11, 9, 8, 30), ...draft }));
  return {
    kept,
    async put(path, sha, json) {
      kept.set(path, { sha, json });
    },
    async remove(path) {
      kept.delete(path);
    },
    async orphans() {
      return orphans;
    },
    async discard(id) {
      orphans = orphans.filter((d) => d.id !== id);
    },
  };
}
