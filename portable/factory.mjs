import { DatabaseSync } from "node:sqlite";
import { randomUUID, createHash } from "node:crypto";
import { dirname, join } from "node:path";
import { mkdirSync, writeFileSync, lstatSync } from "node:fs";
import { check } from "../src/server/validate.ts";
import { verifyAdminPassword } from "../src/server/service.ts";

export const owner = { id: "standalone-owner", name: "admin" };
function summary(sql, session) {
  check(
    session &&
      sql
        .prepare("SELECT 1 FROM security WHERE id=? AND value=? AND expiry>?")
        .get("session-" + session, owner.id, Date.now()),
    "请重新登录 admin",
    403,
  );
  const teams = sql.prepare("SELECT id,revision FROM teams ORDER BY id").all();
  const accounts = sql
    .prepare("SELECT count(*) AS n FROM security WHERE id LIKE 'account-%'")
    .get().n;
  return {
    groups: teams.length,
    accounts,
    version: createHash("sha256")
      .update(JSON.stringify([session, teams, accounts]))
      .digest("hex"),
  };
}
export function factorySummary(db, session) {
  return db.transaction((sql) => summary(sql, session));
}
function backup(sql) {
  const file = sql.prepare("PRAGMA database_list").get().file;
  if (!file) throw Error("需要可备份的文件数据库");
  const dir = join(dirname(file), "factory-backups");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (!lstatSync(dir).isDirectory()) throw Error("备份目录不可用");
  const name =
    "before-reset-" +
    new Date().toISOString().replace(/[:.]/g, "-") +
    "-" +
    randomUUID() +
    ".sqlite";
  const path = join(dir, name);
  // The writer holds BEGIN IMMEDIATE. A separate reader snapshots the last
  // committed database, including the WAL, before any deletion is attempted.
  writeFileSync(path, "", { flag: "wx", mode: 0o600 });
  const reader = new DatabaseSync(file, { readOnly: true });
  try {
    reader.prepare("VACUUM INTO ?").run(path);
  } finally {
    reader.close();
  }
  const copy = new DatabaseSync(path, { readOnly: true });
  try {
    if (
      copy.prepare("PRAGMA integrity_check").get().integrity_check !== "ok" ||
      copy.prepare("PRAGMA foreign_key_check").get()
    )
      throw Error("备份校验失败");
    for (const table of [
      "teams",
      "work_events",
      "work_heads",
      "work_identities",
      "plan_versions",
      "first_baselines",
      "security",
      "applied",
    ]) {
      const count = "SELECT COUNT(*) AS n FROM " + table;
      if (copy.prepare(count).get().n !== sql.prepare(count).get().n)
        throw Error("备份校验失败");
    }
  } finally {
    copy.close();
  }
  return name;
}
export async function resetFactory(db, session, form) {
  const before = factorySummary(db, session);
  check(
    form.confirm === "恢复出厂设置" &&
      typeof form.version === "string" &&
      form.version,
    "请输入完整确认文字",
    400,
  );
  check(
    before.version === form.version,
    "计划或账号已变更，请重新打开确认页",
    409,
  );
  const secret = await db.one("SELECT value FROM security WHERE id='password'");
  check(secret, "请重新登录", 403);
  await verifyAdminPassword(
    db,
    owner.id,
    form.password,
    secret,
    false,
    Date.now(),
  );
  return db.transaction((sql) => {
    check(
      summary(sql, session).version === form.version,
      "数据已变化，请重新确认",
      409,
    );
    const file = backup(sql);
    sql.exec(
      "DELETE FROM work_events; DELETE FROM first_baselines; DELETE FROM plan_versions; DELETE FROM teams; DELETE FROM security WHERE id<>'database-instance';",
    );
    sql
      .prepare("INSERT INTO security VALUES ('site-generation',?,0)")
      .run(randomUUID());
    return file;
  });
}
