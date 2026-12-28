import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connect } from "../portable/sqlite.mjs";

const migrations = new URL("../drizzle/", import.meta.url);
const names = readdirSync(migrations)
  .filter((f) => f.endsWith(".sql"))
  .sort();

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), "sx-identity-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return join(dir, "db.sqlite");
}

function raw(file, change) {
  const db = new DatabaseSync(file);
  try {
    return change(db);
  } finally {
    db.close();
  }
}

function legacy(file, count) {
  raw(file, (db) => {
    db.exec("CREATE TABLE applied(name TEXT PRIMARY KEY)");
    for (const name of names.slice(0, count)) {
      db.exec(readFileSync(new URL(name, migrations), "utf8"));
      db.prepare("INSERT INTO applied VALUES (?)").run(name);
    }
    db.exec(`INSERT INTO teams(id,name,revision,data,members,history)
      VALUES('demo','历史',2,'{"projects":[]}', '[{"id":"a","manager":true}]','[]');
      INSERT INTO security VALUES('account-old','原账号',0);`);
  });
}

function withoutWrite(file, options, reason) {
  const before = readFileSync(file);
  assert.throws(() => connect(file, options), reason);
  assert.ok(readFileSync(file).equals(before), "拒绝时不得改写源库");
}

test("拒绝陌生 SQLite、伪造的迁移清单及外部应用标记，检查前不改日志模式", (t) => {
  for (const sql of [
    "CREATE TABLE other_app(id INTEGER PRIMARY KEY)",
    "CREATE TABLE applied(name TEXT PRIMARY KEY)",
    `CREATE TABLE applied(name TEXT PRIMARY KEY);
     INSERT INTO applied VALUES('${names[0]}');
     CREATE TABLE teams(id TEXT);
     CREATE TABLE security(id TEXT)`,
    "PRAGMA application_id = 123456",
  ]) {
    const file = fixture(t);
    raw(file, (db) => db.exec(sql));
    withoutWrite(file, undefined, /时序数据库/);
    assert.ok(!existsSync(file + "-wal") && !existsSync(file + "-shm"));
  }
});

test("生产模式拒绝缺失或空库，不创建新文件", (t) => {
  const file = fixture(t);
  const opts = { requireExisting: true, instanceId: randomUUID() };
  assert.throws(() => connect(file, opts), /已有数据库/);
  assert.equal(existsSync(file), false);
  writeFileSync(file, "");
  withoutWrite(file, opts, /已有数据库/);
  withoutWrite(file, { instanceId: "invalid" }, /实例编号/);
});

test("合法旧库自动绑定并连续升级，重开和旧版 SQL 读写保持原有账号、历史、权限和编号", async (t) => {
  const file = fixture(t);
  legacy(file, 2);
  const instanceId = randomUUID();
  const config = { requireExisting: true, instanceId };
  const versions = raw(file, (db) =>
    db.prepare("SELECT * FROM plan_versions").all(),
  );
  withoutWrite(file, { ...config, allowLegacy: false }, /未绑定/);
  for (let i = 0; i < 2; i++) {
    const db = connect(file, { ...config, allowLegacy: i === 0 });
    try {
      assert.equal(db.instanceId, instanceId);
      assert.equal(
        (await db.one("PRAGMA application_id")).application_id,
        0x53585131,
      );
      assert.equal(
        (await db.one("SELECT value FROM security WHERE id='account-old'"))
          .value,
        "原账号",
      );
      assert.equal(
        (await db.one("SELECT members FROM teams")).members,
        '[{"id":"a","manager":true}]',
      );
      assert.deepEqual(await db.all("SELECT * FROM plan_versions"), versions);
      assert.deepEqual(
        (await db.all("SELECT name FROM applied ORDER BY name")).map(
          (row) => row.name,
        ),
        names,
      );
      if (!i)
        raw(file, (sql) =>
          sql.exec("INSERT INTO security VALUES('old-session','user',1)"),
        );
      else
        assert.equal(
          (await db.one("SELECT value FROM security WHERE id='old-session'"))
            .value,
          "user",
        );
    } finally {
      db.close();
    }
  }
  withoutWrite(file, { ...config, instanceId: randomUUID() }, /实例编号/);
  raw(file, (db) =>
    db.exec("DELETE FROM security WHERE id='database-instance'"),
  );
  withoutWrite(file, config, /实例编号/);
});

test("全新文件分配独立编号，缺失任一标记不能静默重绑，数据库版本不连续时拒绝升级", (t) => {
  const first = fixture(t),
    second = fixture(t);
  const a = connect(first),
    b = connect(second);
  a.close();
  b.close();
  assert.ok(a.instanceId && b.instanceId && a.instanceId !== b.instanceId);
  const again = connect(first);
  assert.equal(again.instanceId, a.instanceId);
  again.close();
  raw(first, (db) => db.exec("PRAGMA application_id=0"));
  withoutWrite(first, undefined, /时序数据库/);
  raw(second, (db) =>
    db.prepare("DELETE FROM applied WHERE name=?").run(names[2]),
  );
  withoutWrite(second, undefined, /数据库版本/);
});

test("标记写入中断时身份和迁移全部回滚，修复后可自动重试", async (t) => {
  const file = fixture(t);
  legacy(file, 1);
  raw(file, (db) =>
    db.exec(`CREATE TRIGGER interrupt BEFORE INSERT ON security
    WHEN NEW.id='database-instance' BEGIN SELECT RAISE(ABORT,'interrupt'); END`),
  );
  assert.throws(() => connect(file), /interrupt/);
  raw(file, (db) => {
    assert.equal(db.prepare("PRAGMA application_id").get().application_id, 0);
    assert.equal(db.prepare("SELECT count(*) n FROM applied").get().n, 1);
    assert.equal(db.prepare("SELECT count(*) n FROM security").get().n, 1);
    assert.equal(
      db
        .prepare(
          "SELECT count(*) n FROM sqlite_schema WHERE name='plan_versions'",
        )
        .get().n,
      0,
    );
    db.exec("DROP TRIGGER interrupt");
  });
  const db = connect(file);
  try {
    assert.ok(db.instanceId);
    assert.equal((await db.one("SELECT count(*) n FROM plan_versions")).n, 1);
  } finally {
    db.close();
  }
});

test("缺少历史记录触发器或台账表的数据库须在补写实例编号之前停止", (t) => {
  for (const sql of [
    "DROP TRIGGER save_plan_version",
    "DROP TABLE work_heads",
  ]) {
    const file = fixture(t);
    legacy(file, names.length);
    raw(file, (db) => db.exec(sql));
    withoutWrite(file, undefined, /时序数据库/);
  }
});
