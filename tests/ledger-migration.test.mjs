import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connect } from "../portable/sqlite.mjs";

const event = {
  project: "p",
  task: "t",
  person: "u",
  account: "a",
  title: '开发 "A" 🚀',
  at: 1234,
  day: "2026-01-01",
  by: "甲",
  action: "登记",
  stage: "development",
  days: 0.5,
};
const work = {
  version: 1,
  links: [{ person: "u", account: "a" }],
  progress: [
    {
      person: "u",
      account: "a",
      task: "t",
      project: "p",
      at: 1234,
      status: "active",
    },
  ],
  events: [
    { ...event, archived: true },
    event,
    event,
    { ...event, days: 0 },
    { ...event, project: "other" },
    {
      ...event,
      task: "p",
      action: "核对项目投入",
      stage: undefined,
      days: undefined,
    },
  ],
};
const rows = "SELECT team,seq,payload FROM work_events ORDER BY team,seq";
const events = JSON.parse(JSON.stringify(work.events));
function oldDatabase(t) {
  const dir = mkdtempSync(join(tmpdir(), "shixu-ledger-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "old.sqlite");
  const sql = new URL("../drizzle/", import.meta.url);
  const old = new DatabaseSync(file);
  old.exec("CREATE TABLE applied(name TEXT PRIMARY KEY)");
  for (const name of readdirSync(sql)
    .filter((x) => /^000[0-3]_.*\.sql$/.test(x))
    .sort()) {
    old.exec(readFileSync(new URL(name, sql), "utf8"));
    old.prepare("INSERT INTO applied VALUES (?)").run(name);
  }
  const insert = old.prepare("INSERT INTO teams VALUES (?, ?, 15, ?, ?, ?, ?)");
  for (const [id, value] of [
    ["a", work],
    ["b", { ...work, events: [event] }],
    ["c", {}],
  ]) {
    insert.run(
      id,
      id,
      '{"projects":[{"id":"p","baseline":"2026-01-01"}]}',
      '[{"id":"a","name":"甲","manager":true,"projects":[]}]',
      '[{"by":"甲","action":"旧记录","at":1234}]',
      JSON.stringify(value),
    );
  }
  return { old, file };
}

test("0003 迁移保留组内原序、重复更正、零投入、归档和账号，失败回滚后重启不重复", async (t) => {
  const { old, file } = oldDatabase(t);
  const teams = old.prepare("SELECT * FROM teams ORDER BY id").all();
  const versions = old
    .prepare("SELECT * FROM plan_versions ORDER BY team")
    .all();
  const baselines = old
    .prepare("SELECT * FROM first_baselines ORDER BY team")
    .all();
  old.exec(
    "CREATE TRIGGER interrupt BEFORE INSERT ON applied BEGIN SELECT RAISE(ABORT,'interrupt'); END",
  );
  old.close();
  assert.throws(() => connect(file), /interrupt/);
  const repair = new DatabaseSync(file);
  assert.deepEqual(
    repair.prepare("SELECT * FROM teams ORDER BY id").all(),
    teams,
  );
  assert.equal(repair.prepare("SELECT count(*) AS n FROM applied").get().n, 4);
  assert.equal(
    repair
      .prepare("SELECT 1 FROM sqlite_master WHERE name='work_events'")
      .get(),
    undefined,
  );
  repair.exec("DROP TRIGGER interrupt");
  repair.close();

  for (const team of teams) {
    const state = JSON.parse(team.work);
    delete state.events;
    team.work = JSON.stringify(state);
    team.work_delta = null;
  }
  for (let iteration = 0; iteration < 2; iteration++) {
    const db = connect(file);
    try {
      assert.deepEqual(await db.all("SELECT * FROM teams ORDER BY id"), teams);
      assert.deepEqual(
        await db.all("SELECT * FROM plan_versions ORDER BY team"),
        versions,
      );
      assert.deepEqual(
        await db.all("SELECT * FROM first_baselines ORDER BY team"),
        baselines,
      );
      assert.deepEqual(
        (await db.all(rows)).map(({ team, seq, payload }) => [
          team,
          seq,
          JSON.parse(payload),
        ]),
        [...events.map((e, i) => ["a", i, e]), ["b", 0, event]],
      );
      await assert.rejects(
        db.write("UPDATE teams SET work=? WHERE id='a'", JSON.stringify(work)),
        /台账/,
      );
      await assert.rejects(
        db.write("UPDATE teams SET revision=16,data=data WHERE id='a'"),
        /台账/,
      );
    } finally {
      db.close();
    }
  }
});

test("未知执行版本、损坏或形状异常的内联台账拒绝转换，完整旧库可恢复", (t) => {
  const { old, file } = oldDatabase(t);
  try {
    for (const invalid of [
      "{",
      { ...work, version: 2 },
      { ...work, events: {} },
      { ...work, events: [null] },
      { ...work, events: [{ ...event, days: undefined }] },
      { ...work, events: [{ ...event, archived: false }] },
      { ...work, events: [{ ...event, day: "2026-02-31" }] },
    ]) {
      const raw =
        typeof invalid === "string" ? invalid : JSON.stringify(invalid);
      old.prepare("UPDATE teams SET work=? WHERE id='b'").run(raw);
      assert.throws(() => connect(file), /台账/);
      assert.equal(old.prepare("SELECT count(*) AS n FROM applied").get().n, 4);
      assert.equal(
        old.prepare("SELECT work FROM teams WHERE id='b'").get().work,
        raw,
      );
      assert.equal(
        old.prepare("SELECT work FROM teams WHERE id='a'").get().work,
        JSON.stringify(work),
      );
    }
  } finally {
    old.close();
  }
});

test("增量提交按组追加和改绑，异常批次保护组版本，恢复隔离旧账且序号不复用", async (t) => {
  const { old, file } = oldDatabase(t);
  old.close();
  const db = connect(file);
  t.after(() => db.close());
  const update = (delta) =>
    db.write(
      "UPDATE teams SET revision=revision+1,work_delta=? WHERE id='a'",
      JSON.stringify(delta),
    );
  const moves = [{ project: "p", task: "t", to: "next" }];
  const before = await db.all(rows);
  await assert.rejects(update({ moves, append: [event, {}] }), /台账/);
  assert.equal(
    (await db.one("SELECT revision FROM teams WHERE id='a'")).revision,
    15,
  );
  assert.deepEqual(await db.all(rows), before);
  const appended = [event, { ...event, days: 0 }];
  await update({ moves, append: appended });
  const moved = [
    ...events.map((e, i) => (i >= 1 && i <= 3 ? { ...e, task: "next" } : e)),
    ...appended,
  ];
  await update({ archive: true });
  await update({ append: [event] });
  assert.deepEqual(
    (await db.all(rows)).map(({ team, seq, payload }) => [
      team,
      seq,
      JSON.parse(payload),
    ]),
    [
      ...moved.map((e, i) => ["a", i, { ...e, archived: true }]),
      ["a", moved.length, event],
      ["b", 0, event],
    ],
  );
  assert.equal(
    (await db.one("SELECT work_delta FROM teams WHERE id='a'")).work_delta,
    null,
  );
});
