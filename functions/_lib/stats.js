// Anonymous usage figures for Skizz's creator: counters by day, with no address, user agent, name or id kept.
// Each figure is counted on its own, so no two can be tied to one person.
import { reply, sameOrigin, readJson } from "./http.js";
import { readTicket } from "./ticket.js";
import { ensureSchema, first } from "./db.js";
import { FEATURES } from "../../src/domain/features.js";

// Past this many rows written in a day nothing more is counted: the free writes left belong to sharing.
export const STATS_DAILY_ROWS = 40_000;

const COUNT = "INSERT INTO usage (day, metric, value, n) VALUES (?, ?, ?, ?) ON CONFLICT (day, metric, value) DO UPDATE SET n = n + excluded.n";
const oneOf = (value, allowed) => (allowed.includes(value) ? value : "other");
const bucket = (minutes) => (minutes < 1 ? "0" : minutes <= 5 ? "1-5" : minutes <= 15 ? "5-15" : minutes <= 60 ? "15-60" : "60+");

/** The same account gives the same hash within a period only: two days cannot be tied together. */
async function accountHash(secret, period, id) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`stats:${period}:${id}`));
  return btoa(String.fromCharCode(...new Uint8Array(mac))).replaceAll("+", "-").replaceAll("/", "_").slice(0, 22);
}

/** The counters one report adds to, as [metric, value, how many]. */
function counters(body, cf, user) {
  const country = /^[A-Z0-9]{2}$/.test(cf?.country) ? cf.country : "XX";
  const added = [
    ["visit", "", 1],
    ["country", country, 1],
    ["operator", `${country} ${String(cf?.asOrganization ?? "?").slice(0, 60)}`, 1],
    ["device", oneOf(body.device, ["mobile", "tablet", "desktop"]), 1],
    ["lang", oneOf(body.lang, ["fr", "en"]), 1],
    ["account", user ? "signed_in" : "guest", 1],
  ];
  if (body.first === true) added.push(["new_device", "", 1]);
  if (body.installed === true) added.push(["mode", "installed", 1]);
  if (body.offline === true) added.push(["mode", "offline", 1]);
  for (const visit of Array.isArray(body.prev) ? body.prev.slice(0, 3) : []) {
    const minutes = Number.isInteger(visit?.minutes) ? Math.min(480, Math.max(0, visit.minutes)) : 0;
    added.push(["minutes", bucket(minutes), 1], ["minutes_total", "", minutes]);
    const features = new Set(Array.isArray(visit?.features) ? visit.features.filter((f) => FEATURES.includes(f)) : []);
    for (const feature of features) added.push(["feature", feature, 1]);
  }
  return added;
}

/** The handler of POST /api/stats. Whatever fails on our side stays silent: counting never disturbs the app. */
export async function handleStats({ request, env }, now = Date.now()) {
  if (!sameOrigin(request)) return reply(403, { error: "forbidden_origin" });
  const db = env.DB;
  if (!db) return reply(204);
  const body = await readJson(request, 2048);
  if (!body) return reply(400, { error: "bad_request" });
  try {
    await ensureSchema(db);
    const day = new Date(now).toISOString().slice(0, 10);
    const today = await first(db, "SELECT n FROM usage WHERE day = ? AND metric = 'rows' AND value = ''", day);
    if (today?.n >= STATS_DAILY_ROWS) return reply(204);
    const user = env.TICKET_SECRET ? await readTicket(env.TICKET_SECRET, request.headers.get("X-Skizz-Ticket"), now) : null;
    const statements = counters(body, request.cf, user).map(([metric, value, n]) => db.prepare(COUNT).bind(day, metric, value, n));
    if (user) {
      for (const period of [`d:${day}`, `m:${day.slice(0, 7)}`, "all"]) {
        statements.push(db.prepare("INSERT OR IGNORE INTO actives (period, hash) VALUES (?, ?)").bind(period, await accountHash(env.TICKET_SECRET, period, user.id)));
      }
    }
    statements.push(db.prepare(COUNT).bind(day, "rows", "", statements.length + 1));
    await db.batch(statements);
  } catch {
    // The database is out or its quota spent: this visit is not counted.
  }
  return reply(204);
}
