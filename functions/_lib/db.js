// The D1 schema, created on first use, and the few queries shared by the space routes.

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS spaces (id TEXT PRIMARY KEY, kind TEXT NOT NULL, mode TEXT NOT NULL, comments TEXT NOT NULL,
     owner_id INTEGER NOT NULL, write_hash TEXT, invite_hash TEXT, invite_expires INTEGER, epoch INTEGER NOT NULL DEFAULT 1, created INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS docs (space_id TEXT NOT NULL, doc_id TEXT NOT NULL, version INTEGER NOT NULL, blob TEXT,
     size INTEGER NOT NULL, epoch INTEGER NOT NULL, updated INTEGER NOT NULL, PRIMARY KEY (space_id, doc_id))`,
  `CREATE TABLE IF NOT EXISTS chunks (blob TEXT NOT NULL, n INTEGER NOT NULL, data BLOB NOT NULL, PRIMARY KEY (blob, n))`,
  `CREATE TABLE IF NOT EXISTS comments (space_id TEXT NOT NULL, id TEXT NOT NULL, parent_id TEXT, login TEXT,
     resolved INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL, data BLOB NOT NULL, PRIMARY KEY (space_id, id))`,
  `CREATE TABLE IF NOT EXISTS members (space_id TEXT NOT NULL, user_id INTEGER NOT NULL, login TEXT NOT NULL,
     public_key TEXT NOT NULL, proof TEXT NOT NULL, PRIMARY KEY (space_id, user_id))`,
  `CREATE TABLE IF NOT EXISTS rotations (space_id TEXT NOT NULL, epoch INTEGER NOT NULL, key_proof TEXT NOT NULL,
     wrapped_keys TEXT NOT NULL, PRIMARY KEY (space_id, epoch))`,
  // A share link can stop working at a date the server checks: kept apart so existing tables need no migration.
  `CREATE TABLE IF NOT EXISTS expiries (space_id TEXT PRIMARY KEY, expires INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS sessions (id_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL, login TEXT NOT NULL,
     installation_id INTEGER NOT NULL, repo_id INTEGER NOT NULL, repo_owner TEXT NOT NULL, repo_name TEXT NOT NULL,
     created INTEGER NOT NULL, last_seen INTEGER NOT NULL, expires INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS hits (key TEXT NOT NULL, window INTEGER NOT NULL, count INTEGER NOT NULL, PRIMARY KEY (key, window))`,
  // Anonymous usage (functions/_lib/stats.js): the key is the whole table, so a count is one row written.
  `CREATE TABLE IF NOT EXISTS usage (day TEXT NOT NULL, metric TEXT NOT NULL, value TEXT NOT NULL, n INTEGER NOT NULL,
     PRIMARY KEY (day, metric, value)) WITHOUT ROWID`,
  `CREATE TABLE IF NOT EXISTS actives (period TEXT NOT NULL, hash TEXT NOT NULL, PRIMARY KEY (period, hash)) WITHOUT ROWID`,
];

const ready = new WeakSet();

export async function ensureSchema(db) {
  if (ready.has(db)) return;
  await db.batch(SCHEMA.map((sql) => db.prepare(sql)));
  ready.add(db);
}

export const run = async (db, sql, ...values) => (await db.prepare(sql).bind(...values).run()).meta.changes;
export const first = (db, sql, ...values) => db.prepare(sql).bind(...values).first();
export const all = async (db, sql, ...values) => (await db.prepare(sql).bind(...values).all()).results;

/** One more hit for `key` in the current window; false once there were more than `max`. */
export async function allow(db, key, max, now, windowMs = 10 * 60 * 1000) {
  const window = Math.floor(now / windowMs);
  await run(db, "DELETE FROM hits WHERE key = ? AND window < ?", key, window);
  const row = await first(db, "INSERT INTO hits (key, window, count) VALUES (?, ?, 1) ON CONFLICT (key, window) DO UPDATE SET count = count + 1 RETURNING count", key, window);
  return row.count <= max;
}
