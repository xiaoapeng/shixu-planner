import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { handle } from "../src/server/service.ts";
import { validate } from "../src/server/validate.ts";
import { sample } from "../src/domain/sample.ts";
import { today } from "../src/domain/plan.ts";
import { connect } from "../portable/sqlite.mjs";

test("0002 旧库升级失败回滚，修复后重启不改历史和授权，旧客户端保存保留执行数据", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "shixu-work-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "upgrade.sqlite");
  const sql = new URL("../drizzle/", import.meta.url);
  const files = readdirSync(sql)
    .filter((name) => name.endsWith(".sql"))
    .sort();
  const old = new DatabaseSync(file);
  old.exec("CREATE TABLE applied(name TEXT PRIMARY KEY)");
  for (const name of files.slice(0, 3)) {
    old.exec(readFileSync(new URL(name, sql), "utf8"));
    old.prepare("INSERT INTO applied VALUES (?)").run(name);
  }
  const owner = { id: "group-owner", name: "组管" };
  const user = { id: "reviewer", name: "编辑" };
  const members = JSON.stringify([
    { ...owner, projects: [], manager: true },
    { ...user, projects: ["alpha"], manager: false },
  ]);
  const data = JSON.stringify(validate(sample()));
  old
    .prepare("INSERT INTO teams VALUES ('team','旧组',7,?,?,'[]')")
    .run(data, members);
  const versions = old.prepare("SELECT * FROM plan_versions").all();
  // Abort after ALTER TABLE but before marking the migration as applied.
  old.exec(`CREATE TRIGGER interrupt BEFORE INSERT ON applied
    BEGIN SELECT RAISE(ABORT,'interrupt'); END`);
  old.close();
  assert.throws(() => connect(file), /interrupt/);
  const repair = new DatabaseSync(file);
  assert.equal(repair.prepare("SELECT count(*) n FROM applied").get().n, 3);
  assert.equal(
    repair
      .prepare("PRAGMA table_info(teams)")
      .all()
      .some((r) => r.name === "work"),
    false,
  );
  repair.exec("DROP TRIGGER interrupt");
  repair.close();

  let db = connect(file);
  t.after(() => db.close());
  async function request(actor, op, args = {}, status = 200) {
    const response = await handle(
      db,
      actor,
      { group: "team", op, ...args },
      "",
    );
    const value = await response.json();
    assert.equal(response.status, status, value.error);
    return value;
  }
  for (let i = 0; i < 2; i++) {
    const team = await db.one("SELECT * FROM teams WHERE id='team'");
    assert.deepEqual(
      { ...team },
      {
        id: "team",
        name: "旧组",
        revision: 7,
        data,
        members,
        history: "[]",
        work: "{}",
        work_delta: null,
      },
    );
    assert.deepEqual(await db.all("SELECT * FROM plan_versions"), versions);
    assert.deepEqual(
      (await db.all("SELECT name FROM applied ORDER BY name")).map(
        (f) => f.name,
      ),
      files,
    );
    db.close();
    db = connect(file);
  }
  const bound = await request(owner, "bind", {
    revision: 7,
    person: "p2",
    account: user.id,
  });
  const review = await request(user, "progress", {
    revision: bound.revision,
    task: "at1",
    status: "review",
    note: "核对",
  });
  assert.deepEqual(await db.all("SELECT * FROM plan_versions"), versions);
  db.close();
  db = connect(file);
  assert.deepEqual((await request(user, "read")).work, review.work);
  const legacy = await request(user, "save", {
    data: review.data,
    revision: review.revision,
  });
  assert.deepEqual(legacy.work, review.work);

  // A snapshot error must roll back revision, completion and feedback together.
  const before = await db.one("SELECT * FROM teams");
  await db.write(`CREATE TRIGGER fail_snapshot BEFORE INSERT ON plan_versions
    BEGIN SELECT RAISE(ABORT, 'snapshot failed'); END`);
  const acceptance = {
    revision: legacy.revision,
    task: "at1",
    actual: today(),
  };
  await request(user, "accept", acceptance, 500);
  assert.deepEqual(await db.one("SELECT * FROM teams"), before);
  await db.write("DROP TRIGGER fail_snapshot");
  const accepted = await request(user, "accept", acceptance);
  assert.deepEqual(accepted.work, { person: "p2", progress: [] });
  assert.equal(
    accepted.data.projects[0].features[0].tasks[1].actual,
    acceptance.actual,
  );
  assert.equal((await db.one("SELECT count(*) n FROM plan_versions")).n, 3);
});
