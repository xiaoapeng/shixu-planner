import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
export function connect(filename = ":memory:") {
  const db = new DatabaseSync(filename);
  // Inspect the migration history under the same lock as the upgrade.
  // Both local entry points may start against this file at the same time.
  try {
    db.exec("PRAGMA busy_timeout=5000;PRAGMA journal_mode=WAL;BEGIN IMMEDIATE");
    db.exec("CREATE TABLE IF NOT EXISTS applied (name TEXT PRIMARY KEY)");
    const dir = new URL("../drizzle/", import.meta.url);
    const files = fs
      .readdirSync(dir)
      .filter((n) => n.endsWith(".sql"))
      .sort();
    const applied = db.prepare("SELECT name FROM applied ORDER BY name").all();
    if (!files.length || applied.some((row, i) => row.name !== files[i]))
      throw Error(
        "数据库版本高于当前程序或迁移记录不连续，请检查程序版本及备份，已停止启动",
      );
    for (const name of files.slice(applied.length)) {
      db.exec(fs.readFileSync(new URL(name, dir), "utf8"));
      db.prepare("INSERT INTO applied VALUES (?)").run(name);
    }
    db.exec("COMMIT");
  } catch (error) {
    // Closing the connection also rolls back any uncommitted DDL and records.
    db.close();
    throw error;
  }
  const listeners = new Set();
  const version = db.prepare("PRAGMA data_version");
  function notify() {
    for (const listener of listeners) listener();
  }
  const epoch = db.prepare(
    "SELECT value FROM security WHERE id='site-generation'",
  );
  const store = {
    snapshotScope: {},
    dataVersion: () => version.get().data_version,
    onCommit(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    one: async (sql, ...args) => db.prepare(sql).get(...args),
    all: async (sql, ...args) => db.prepare(sql).all(...args),
    async write(sql, ...args) {
      const changes = Number(db.prepare(sql).run(...args).changes);
      if (changes) notify();
      return changes;
    },
    // Synchronous only. Never yield between consuming an invite and adding its member.
    transaction(fn) {
      db.exec("BEGIN IMMEDIATE");
      let result;
      try {
        result = fn(db);
        if (result?.then) throw Error("需要同步事务");
        db.exec("COMMIT");
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
      notify();
      return result;
    },
    // Protect pending requests on both server processes from a factory reset
    // that commits while they await password verification or other async work.
    scoped() {
      const generation = epoch.get()?.value;
      function checked(fn) {
        return store.transaction((sql) => {
          if (epoch.get()?.value !== generation)
            throw Object.assign(Error("站点已重置，请重新登录"), {
              status: 401,
            });
          return fn(sql);
        });
      }
      return {
        ...store,
        transaction: checked,
        async write(sql, ...args) {
          return checked((conn) =>
            Number(conn.prepare(sql).run(...args).changes),
          );
        },
      };
    },
    close: () => db.close(),
  };
  return store;
}
