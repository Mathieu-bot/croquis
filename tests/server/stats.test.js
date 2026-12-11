// Anonymous usage: what is counted, and that nothing identifies who was counted.
import { test } from "node:test";
import assert from "node:assert/strict";
import { handleStats, STATS_DAILY_ROWS } from "../../functions/_lib/stats.js";
import { signTicket } from "../../functions/_lib/ticket.js";
import { all, ensureSchema, run } from "../../functions/_lib/db.js";
import { createD1 } from "../fakes/d1.js";

const ORIGIN = "https://skizz.pages.dev";
const SECRET = "ticket-secret";
const DAY = Date.parse("2026-12-11T10:00:00Z");

function send(env, body, { now = DAY, ticket, origin = ORIGIN } = {}) {
  const request = new Request(`${ORIGIN}/api/stats`, {
    method: "POST",
    headers: { Origin: origin, "CF-Connecting-IP": "41.188.1.2", "User-Agent": "SecretBrowser/9", ...(ticket && { "X-Skizz-Ticket": ticket }) },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
  Object.defineProperty(request, "cf", { value: { country: "MG", asOrganization: "Telma" } });
  return handleStats({ request, env }, now).then((res) => res.status);
}

const REPORT = { v: 1, first: true, lang: "fr", device: "mobile", installed: true, offline: false, prev: [{ minutes: 7, features: ["comment", "comment", "invented_name"] }] };
const server = () => ({ DB: createD1(), TICKET_SECRET: SECRET });
const counts = async (db) => Object.fromEntries((await all(db, "SELECT metric, value, n FROM usage")).map((r) => [`${r.metric}=${r.value}`, r.n]));

test("a visit adds to each counter on its own, with its previous visit's minutes", async () => {
  const env = server();
  assert.equal(await send(env, REPORT), 204);
  assert.equal(await send(env, REPORT), 204);
  const n = await counts(env.DB);
  for (const key of ["visit=", "new_device=", "country=MG", "operator=MG Telma", "device=mobile", "lang=fr", "account=guest", "mode=installed", "minutes=5-15", "feature=comment"]) assert.equal(n[key], 2, key);
  assert.equal(n["minutes_total="], 14);
  assert.equal(n["rows="], Object.keys(n).length * 2); // each report spends one row a counter, its own included
  assert.equal(Object.keys(n).some((key) => key.includes("invented_name")), false);
});

test("an account is counted once a period, under hashes that cannot be tied across days, and nothing names it", async () => {
  const env = server();
  const ticket = await signTicket(SECRET, { id: 4815162342, login: "someone" }, DAY);
  await send(env, REPORT, { ticket });
  await send(env, REPORT, { ticket });
  await send(env, REPORT, { ticket: await signTicket(SECRET, { id: 4815162342, login: "someone" }, DAY + 86_400_000), now: DAY + 86_400_000 });
  const rows = await all(env.DB, "SELECT period, hash FROM actives ORDER BY period");
  assert.deepEqual(rows.map((r) => r.period), ["all", "d:2026-12-11", "d:2026-12-12", "m:2026-12"]);
  assert.equal(new Set(rows.map((r) => r.hash)).size, 4);
  const stored = JSON.stringify([rows, await all(env.DB, "SELECT * FROM usage")]);
  for (const secret of ["41.188.1.2", "SecretBrowser", "4815162342", "someone"]) assert.equal(stored.includes(secret), false, secret);
});

test("foreign, oversized and unreadable reports are refused; a failing or full database stays silent", async () => {
  const env = server();
  assert.equal(await send(env, REPORT, { origin: "https://evil.example" }), 403);
  assert.equal(await send(env, "{".padEnd(3000, " ")), 400);
  assert.equal(await send(env, "nope"), 400);
  assert.equal(await send({}, REPORT), 204);
  assert.equal(await send({ DB: { prepare() { throw new Error("quota"); }, batch() { throw new Error("quota"); } } }, REPORT), 204);

  await ensureSchema(env.DB);
  await run(env.DB, "INSERT INTO usage (day, metric, value, n) VALUES ('2026-12-11', 'rows', '', ?)", STATS_DAILY_ROWS);
  assert.equal(await send(env, REPORT), 204);
  assert.equal((await all(env.DB, "SELECT * FROM usage")).length, 1);
});
