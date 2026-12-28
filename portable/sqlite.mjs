import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import {
  inspectDatabase,
  bindDatabase,
  validInstanceId,
} from "./database-identity.mjs";

export function connect(
  filename = ":memory:",
  { instanceId, requireExisting = false, allowLegacy = true } = {},
) {
  if (instanceId !== undefined && !validInstanceId(instanceId))
    throw Error("数据库实例编号格式无效");
  const memory = filename === ":memory:";
  const file = memory
    ? undefined
    : fs.statSync(filename, { throwIfNoEntry: false });
  if ((requireExisting || !allowLegacy) && (!file?.isFile() || !file.size))
    throw Error("请指定已有数据库，已停止启动");
  const options = {
    instanceId,
    allowLegacy,
    fresh: !file?.size && !requireExisting,
  };
  const db = new DatabaseSync(filename);
  let bound;
  try {
    const dir = new URL("../drizzle/", import.meta.url);
    const files = fs
      .readdirSync(dir)
      .filter((n) => n.endsWith(".sql"))
      .sort();
    db.exec("PRAGMA busy_timeout=5000");
    // A WAL switch modifies the file header, so reject unrelated databases first.
    // Check again under the migration lock in case another entry upgraded first.
    if (!options.fresh) {
      db.exec("BEGIN");
      inspectDatabase(db, files, options);
      db.exec("COMMIT");
    }
    db.exec("PRAGMA journal_mode=WAL;BEGIN IMMEDIATE");
    const identity = inspectDatabase(db, files, options);
    db.exec("CREATE TABLE IF NOT EXISTS applied (name TEXT PRIMARY KEY)");
    for (const name of files.slice(identity.applied)) {
      db.exec(fs.readFileSync(new URL(name, dir), "utf8"));
      db.prepare("INSERT INTO applied VALUES (?)").run(name);
    }
    if (!memory) bound = identity.bound ?? bindDatabase(db, instanceId);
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
    instanceId: bound,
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
