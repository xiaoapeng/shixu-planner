import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
export function connect(filename = ":memory:") {
  const db = new DatabaseSync(filename);
  db.exec(
    "PRAGMA busy_timeout=5000;PRAGMA journal_mode=WAL;CREATE TABLE IF NOT EXISTS applied (name TEXT PRIMARY KEY)",
  );
  const dir = new URL("../drizzle/", import.meta.url);
  for (const name of fs
    .readdirSync(dir)
    .filter((n) => n.endsWith(".sql"))
    .sort()) {
    if (db.prepare("SELECT name FROM applied WHERE name=?").get(name)) continue;
    db.exec("BEGIN IMMEDIATE");
    try {
      db.exec(fs.readFileSync(new URL(name, dir), "utf8"));
      db.prepare("INSERT INTO applied VALUES (?)").run(name);
      db.exec("COMMIT");
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
  }
  return {
    one: async (sql, ...args) => db.prepare(sql).get(...args),
    all: async (sql, ...args) => db.prepare(sql).all(...args),
    write: async (sql, ...args) => Number(db.prepare(sql).run(...args).changes),
    close: () => db.close(),
  };
}
