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

test("0004 升级把归档排除在摘要之外，保留原始流水字节、顺序与快照，回滚、重启和移交一致", async (t) => {
  const { old, file } = oldDatabase(t);
  const sql = new URL("../drizzle/", import.meta.url);
  const name = readdirSync(sql).find((x) => x.startsWith("0004_"));
  old.exec(readFileSync(new URL(name, sql), "utf8"));
  old.prepare("INSERT INTO applied VALUES(?)").run(name);
  const original = old.prepare(rows).all();
  const plans = old
    .prepare("SELECT * FROM plan_versions ORDER BY team,revision")
    .all();
  const teams = old.prepare("SELECT * FROM teams ORDER BY id").all();
  old.exec(
    "CREATE TRIGGER interrupt BEFORE INSERT ON applied BEGIN SELECT RAISE(ABORT,'interrupt'); END",
  );
  old.close();
  assert.throws(() => connect(file), /interrupt/);
  const repair = new DatabaseSync(file);
  assert.equal(
    repair.prepare("SELECT 1 FROM sqlite_master WHERE name='work_heads'").get(),
    undefined,
  );
  assert.deepEqual(repair.prepare(rows).all(), original);
  repair.exec("DROP TRIGGER interrupt");
  repair.close();
  const byHead =
    "SELECT task,seq,n,first_seq FROM work_heads WHERE team='a' ORDER BY seq";
  const expected = [
    { task: "t", seq: 3, n: 3, first_seq: 1 },
    { task: "t", seq: 4, n: 1, first_seq: 4 },
    { task: "p", seq: 5, n: 1, first_seq: 5 },
  ];
  for (let round = 0; round < 2; round++) {
    const db = connect(file);
    try {
      assert.deepEqual(await db.all(rows), original);
      assert.deepEqual(
        await db.all("SELECT * FROM plan_versions ORDER BY team,revision"),
        plans,
      );
      assert.deepEqual(await db.all("SELECT * FROM teams ORDER BY id"), teams);
      assert.deepEqual(
        (await db.all(byHead)).map((x) => ({ ...x })),
        expected,
      );
    } finally {
      db.close();
    }
  }
  const db = connect(file);
  t.after(() => db.close());
  const update = (delta) =>
    db.write(
      "UPDATE teams SET work_delta=?,revision=revision+1 WHERE id='a'",
      JSON.stringify(delta),
    );
  const moves = [{ project: "p", task: "t", to: "moved" }];
  await assert.rejects(update({ moves, append: [event, {}] }));
  assert.deepEqual(
    (await db.all(byHead)).map((x) => ({ ...x })),
    expected,
  );
  await update({ moves, append: [{ ...event, task: "moved", days: 0.25 }] });
  assert.deepEqual(
    (await db.all(byHead)).map((x) => ({ ...x })),
    [expected[1], expected[2], { task: "moved", seq: 6, n: 4, first_seq: 1 }],
  );
  assert.deepEqual((await db.all(rows))[0], original[0]);
  await update({ archive: true });
  assert.deepEqual(await db.all(byHead), []);
  assert.equal(
    (await db.one("SELECT count(*) n FROM work_heads WHERE team='b'")).n,
    1,
  );
  await update({ append: [event] });
  assert.deepEqual(
    (await db.all(byHead)).map((x) => ({ ...x })),
    [{ task: "t", seq: 7, n: 1, first_seq: 7 }],
  );
});

test("历史编号从全部快照回填，区分项目、工作来源和非工作编号，迁移中断不改原文", async (t) => {
  const { old, file } = oldDatabase(t);
  const dir = new URL("../drizzle/", import.meta.url);
  for (const name of readdirSync(dir)
    .filter((x) => /^000[45]_.*\.sql$/.test(x))
    .sort()) {
    old.exec(readFileSync(new URL(name, dir), "utf8"));
    old.prepare("INSERT INTO applied VALUES(?)").run(name);
  }
  const save = old.prepare(
    "UPDATE teams SET data=?,work_delta='{}',revision=revision+1 WHERE id='a'",
  );
  const project = {
    id: "p",
    features: [
      {
        id: "f",
        tasks: [
          { id: "t", lineage: ["new", "t"], predecessors: [{ id: "ref" }] },
        ],
      },
    ],
    marks: [{ id: "mark" }],
    overheads: [{ id: "o" }],
    rootTasks: [{ id: "r", mergedFrom: "child" }],
  };
  save.run(JSON.stringify({ projects: [project] }));
  save.run(JSON.stringify({ projects: [{ id: "p", features: [] }] }));
  const query = "SELECT * FROM plan_versions ORDER BY team,revision";
  const before = old.prepare(query).all();
  old.exec(
    "CREATE TRIGGER interrupt BEFORE INSERT ON applied BEGIN SELECT RAISE(ABORT,'interrupt'); END",
  );
  old.close();
  assert.throws(() => connect(file), /interrupt/);
  const repair = new DatabaseSync(file);
  assert.equal(
    repair
      .prepare("SELECT 1 FROM sqlite_master WHERE name='work_identities'")
      .get(),
    undefined,
  );
  assert.deepEqual(repair.prepare(query).all(), before);
  repair.exec("DROP TRIGGER interrupt");
  repair.close();
  const db = connect(file);
  t.after(() => db.close());
  assert.deepEqual(await db.all(query), before);
  assert.deepEqual(
    (
      await db.all(
        "SELECT node FROM work_identities WHERE team='a' AND project='p' ORDER BY node",
      )
    ).map((r) => r.node),
    ["child", "f", "new", "o", "r", "t"],
  );
});

test("0007 原子替换快照触发器，保留历史编号与台账，每个项目只提取一次编号", async (t) => {
  const { old, file } = oldDatabase(t);
  const dir = new URL("../drizzle/", import.meta.url);
  for (const name of readdirSync(dir)
    .filter((x) => /^000[456]_.*\.sql$/.test(x))
    .sort()) {
    old.exec(readFileSync(new URL(name, dir), "utf8"));
    old.prepare("INSERT INTO applied VALUES(?)").run(name);
  }
  const trigger =
    "SELECT sql FROM sqlite_master WHERE name='remember_work_identities'";
  const versions = "SELECT * FROM plan_versions ORDER BY team,revision";
  const identities = "SELECT * FROM work_identities ORDER BY team,project,node";
  const update =
    "UPDATE teams SET data=?,work_delta='{}',revision=revision+1 WHERE id='a'";
  const data = (id) =>
    JSON.stringify({
      projects: ["p", "q"].map((project) => ({
        id: project,
        rootTasks: [{ id, mergedFrom: "child" }],
        overheads: [{ id: "meeting" }],
        features: [
          {
            id: "parent",
            tasks: [
              {
                id: "leaf",
                lineage: ["origin", "ignore"],
                predecessors: [{ id: "ref" }],
              },
            ],
          },
        ],
        marks: [{ id: "mark" }],
        phases: [{ id: "phase" }],
      })),
    });
  old.prepare(update).run(data("old"));
  const before = [trigger, versions, identities, rows].map((sql) =>
    old.prepare(sql).all(),
  );
  old.exec(
    "CREATE TRIGGER interrupt BEFORE INSERT ON applied BEGIN SELECT RAISE(ABORT,'interrupt'); END",
  );
  old.close();
  assert.throws(() => connect(file), /interrupt/);
  const retry = new DatabaseSync(file);
  assert.deepEqual(
    [trigger, versions, identities, rows].map((sql) =>
      retry.prepare(sql).all(),
    ),
    before,
  );
  retry.exec("DROP TRIGGER interrupt");
  retry.close();
  const db = connect(file);
  try {
    assert.match((await db.one(trigger)).sql, /AS MATERIALIZED/i);
    for (const [i, sql] of [versions, identities, rows].entries())
      assert.deepEqual(await db.all(sql), before[i + 1]);
    await db.write(update, data("new"));
    assert.deepEqual(
      (await db.all(identities)).map((r) => r.project + "/" + r.node),
      ["p", "q"].flatMap((project) =>
        ["child", "leaf", "meeting", "new", "old", "origin", "parent"].map(
          (id) => project + "/" + id,
        ),
      ),
    );
  } finally {
    db.close();
  }
  const restarted = connect(file);
  t.after(() => restarted.close());
  assert.equal((await restarted.all(versions)).length, before[1].length + 1);
  assert.deepEqual(await restarted.all(rows), before[3]);
  assert.equal((await restarted.all(identities)).length, 14);
  assert.deepEqual(await restarted.all("PRAGMA foreign_key_check"), []);
});
