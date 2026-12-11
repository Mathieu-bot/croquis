// The browser's side of anonymous statistics (functions/_lib/stats.js): one report as a visit opens, carrying
// how long the earlier ones were on screen and what they used. Nothing is sent when the visitor opts out.

export const FEATURES = ["new_drawing", "open_drawing", "share_view", "share_edit", "comment", "folder_join", "history_restore", "trash_restore", "visit_link", "offline_open", "theme_dark"];

const NOW = "skizz-usage"; // this visit so far
const WAITING = "skizz-usage-waiting"; // earlier visits not reported yet
const OFF = "skizz-stats";
const SEEN = "skizz-seen";

/**
 * @param {object} deps
 * @param {typeof fetch} deps.fetchFn
 * @param {Storage} deps.store
 * @param {() => Promise<string | null>} deps.getTicket   null for a guest
 * @param {() => number} deps.now
 * @param {{ doNotTrack: boolean, online: () => boolean, coarse: boolean, shortSide: number, installed: boolean, lang: () => string }} deps.env
 */
export function createUsageStats({ fetchFn, store, getTicket, now, env }) {
  const enabled = () => !env.doNotTrack && store.getItem(OFF) !== "off";
  const read = (key, empty) => {
    try {
      return JSON.parse(store.getItem(key)) ?? empty;
    } catch {
      return empty;
    }
  };
  const current = () => ({ ms: 0, features: [], ...read(NOW, {}) });
  const keep = (key, value) => store.setItem(key, JSON.stringify(value));
  const forget = () => [NOW, WAITING].forEach((key) => store.removeItem(key));

  // The visit before this one joins the queue before anything of this one is noted.
  // shortcut: two tabs open together share the count, so some minutes mix; fine for rough statistics.
  const last = current();
  if (enabled() && (last.ms || last.features.length)) {
    keep(WAITING, [...read(WAITING, []), { minutes: Math.min(480, Math.round(last.ms / 60_000)), features: last.features }].slice(-3));
    store.removeItem(NOW);
  }
  let shownAt = now();

  return {
    enabled,

    /** The page went out of sight: the time on screen is added up. */
    pause() {
      if (shownAt === null) return;
      if (enabled()) keep(NOW, { ...current(), ms: current().ms + now() - shownAt });
      shownAt = null;
    },

    resume() {
      shownAt ??= now();
    },

    note(feature) {
      if (!enabled() || !FEATURES.includes(feature) || current().features.includes(feature)) return;
      keep(NOW, { ...current(), features: [...current().features, feature] });
    },

    setEnabled(on) {
      if (on) return store.removeItem(OFF);
      store.setItem(OFF, "off");
      forget();
    },

    /** Reports this visit. A failure is silent: what waits is sent with a later visit. */
    async send() {
      if (!enabled()) return forget();
      if (!env.online()) return;
      const body = {
        v: 1,
        first: store.getItem(SEEN) === null,
        lang: env.lang(),
        device: !env.coarse ? "desktop" : env.shortSide < 600 ? "mobile" : "tablet",
        installed: env.installed,
        prev: read(WAITING, []),
      };
      try {
        const ticket = await getTicket();
        const res = await fetchFn("/api/stats", { method: "POST", headers: { "Content-Type": "application/json", ...(ticket && { "X-Skizz-Ticket": ticket }) }, body: JSON.stringify(body), keepalive: true });
        if (!res.ok) return;
        store.setItem(SEEN, "1");
        store.removeItem(WAITING);
      } catch {
        // No network or no server: nothing is lost, and nothing is shown.
      }
    },
  };
}
