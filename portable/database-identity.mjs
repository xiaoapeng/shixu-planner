import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

// Both markers live in SQLite and travel with its online backups. The UUID
// identifies the installation, independently of accounts or factory resets.
const application = 0x53585131;
export const validInstanceId = (value) =>
  typeof value === "string" &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value);

function unrelated() {
  throw Error("无法识别为时序数据库，请核对文件路径及备份");
}

// Derive the required objects from the exact migration prefix. Historical
// versions must still have their snapshot triggers and ledger tables; preserve
// extra application-local objects. Do not depend on SQLite's DDL formatting.
const schemas = new Map();
function shape(db) {
  const objects = new Map();
  const columns = db.prepare(
    'SELECT name,upper(type),"notnull",pk FROM pragma_table_info(?) ORDER BY cid',
  );
  for (const { type, name, tbl_name } of db
    .prepare(
      "SELECT type,name,tbl_name FROM sqlite_schema WHERE sql IS NOT NULL AND name NOT GLOB 'sqlite_*'",
    )
    .all()) {
    const signature =
      type === "table" ? JSON.stringify(columns.all(name)) : tbl_name;
    objects.set(type + ":" + name, signature);
  }
  return objects;
}
function requiredSchema(files) {
  const key = files.join("/");
  if (!schemas.has(key)) {
    const reference = new DatabaseSync(":memory:");
    try {
      reference.exec("CREATE TABLE applied(name TEXT PRIMARY KEY)");
      for (const name of files)
        reference.exec(
          readFileSync(new URL("../drizzle/" + name, import.meta.url), "utf8"),
        );
      schemas.set(key, shape(reference));
    } finally {
      reference.close();
    }
  }
  return schemas.get(key);
}

export function inspectDatabase(db, files, { instanceId, allowLegacy, fresh }) {
  const app = db.prepare("PRAGMA application_id").get().application_id;
  if (app && app !== application) unrelated();
  if (!files.length) throw Error("缺少数据库版本文件");
  if (!app && fresh && !db.prepare("SELECT 1 FROM sqlite_schema LIMIT 1").get())
    return { applied: 0 };
  if (
    !db
      .prepare(
        "SELECT 1 FROM sqlite_schema WHERE type='table' AND name='applied'",
      )
      .get()
  )
    unrelated();
  const applied = db.prepare("SELECT name FROM applied ORDER BY name").all();
  if (applied.some((row, i) => row.name !== files[i]))
    throw Error(
      "数据库版本高于当前程序或迁移记录不连续，请检查程序版本及备份，已停止启动",
    );

  if (!applied.length) unrelated();
  const actual = shape(db);
  for (const [name, signature] of requiredSchema(
    files.slice(0, applied.length),
  ))
    if (actual.get(name) !== signature) unrelated();
  const row = db
    .prepare("SELECT value,expiry FROM security WHERE id='database-instance'")
    .get();
  if (!app) {
    if (row) unrelated();
    if (!allowLegacy) throw Error("数据库未绑定，请先核对旧库并升级");
  } else if (
    !validInstanceId(row?.value) ||
    row.expiry !== 0 ||
    (instanceId !== undefined && row.value !== instanceId)
  ) {
    throw Error("数据库实例编号缺失或不匹配，已停止启动");
  }
  return { applied: applied.length, bound: row?.value };
}

export function bindDatabase(db, expected = randomUUID()) {
  db.exec("PRAGMA application_id=" + application);
  db.prepare(
    "INSERT INTO security(id,value,expiry) VALUES('database-instance',?,0)",
  ).run(expected);
  return expected;
}
