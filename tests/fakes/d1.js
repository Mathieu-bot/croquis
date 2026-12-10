// Cloudflare D1 on Node's built-in SQLite: the calls the Functions make (prepare, bind, first, all, run, batch).
import { DatabaseSync } from "node:sqlite";

export function createD1(file = ":memory:") {
  const db = new DatabaseSync(file);
  const statement = (sql, values = []) => ({
    bind: (...bound) => statement(sql, bound),
    first: async () => db.prepare(sql).get(...values) ?? null,
    all: async () => ({ results: db.prepare(sql).all(...values) }),
    run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...values).changes) } }),
  });
  return {
    prepare: (sql) => statement(sql),
    async batch(statements) {
      db.exec("BEGIN");
      try {
        const results = [];
        for (const s of statements) results.push(await s.run());
        db.exec("COMMIT");
        return results;
      } catch (err) {
        db.exec("ROLLBACK");
        throw err;
      }
    },
  };
}
