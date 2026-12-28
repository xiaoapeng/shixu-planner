import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connect } from "../portable/sqlite.mjs";

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), "shixu-upgrade-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return join(dir, "plans.sqlite");
}

function initialDatabase(file) {
  const db = new DatabaseSync(file);
  const first = "0000_first_vance_astro.sql";
  db.exec(
    readFileSync(new URL("../drizzle/" + first, import.meta.url), "utf8"),
  );
  db.exec("CREATE TABLE applied(name TEXT PRIMARY KEY)");
  db.prepare("INSERT INTO applied VALUES (?)").run(first);
  return db;
}

test("旧库自动补齐迁移，重复启动保留旧记录，识别到更高版本时拒绝降级", async (t) => {
  const file = fixture(t);
  const db = initialDatabase(file);
  db.exec("CREATE TABLE legacy(id INTEGER); INSERT INTO legacy VALUES(7)");
  db.close();
  for (let round = 0; round < 2; round++) {
    const current = connect(file);
    try {
      assert.equal((await current.one("SELECT id FROM legacy")).id, 7);
      assert.equal((await current.one("SELECT count(*) AS n FROM teams")).n, 0);
      if (round)
        await current.write("INSERT INTO applied VALUES('9999_future.sql')");
    } finally {
      current.close();
    }
  }
  assert.throws(() => connect(file), /数据库版本/);
});

test("转换中断不会留下部分表或成功标记，修复后能重新升级", (t) => {
  const file = fixture(t);
  const db = initialDatabase(file);
  db.exec(
    "CREATE TABLE plan_versions(id TEXT); INSERT INTO plan_versions VALUES('legacy')",
  );
  assert.throws(() => connect(file), /already exists/);
  assert.equal(db.prepare("SELECT id FROM plan_versions").get().id, "legacy");
  assert.equal(
    db
      .prepare(
        "SELECT name FROM applied WHERE name='0001_absent_agent_brand.sql'",
      )
      .get(),
    undefined,
  );
  db.exec("ALTER TABLE plan_versions RENAME TO legacy");
  connect(file).close();
  assert.equal(db.prepare("SELECT id FROM legacy").get().id, "legacy");
  db.close();
});

test("旧双层项目首次读取无需写库，移动后重启仍保留权限、原排期和逐日负荷", async (t) => {
  const { handle } = await import("../src/server/service.ts");
  const { indexTree, moveNode } = await import("../src/domain/tree.ts");
  const { analyze, hasTreeData } = await import("../src/domain/plan.ts");
  const file = fixture(t);
  const owner = { id: "owner", name: "项目负责人" };
  async function request(body) {
    const db = connect(file);
    try {
      const res = await handle(db, owner, body, "");
      assert.equal(res.status, 200);
      return await res.json();
    } finally {
      db.close();
    }
  }
  const initial = await request({ op: "read" });
  const data = initial.data;
  const original = data.projects[0].features[0].tasks[0];
  original.profile = [0.5, 0, null, 1];
  original.baseline = "2027-01-11";
  original.description = "## 旧版描述";
  const old = await request({
    op: "save",
    group: "demo",
    restorePlan: true,
    data,
    revision: initial.revision,
  });
  assert.equal(hasTreeData(old.data), false);
  const state = await request({ op: "read" });
  assert.deepEqual(state.data, old.data);
  assert.equal(state.revision, old.revision);
  const project = state.data.projects[0];
  assert.equal(indexTree(project).byId.get(original.id).kind, "L3");
  moveNode(project, "a", "b");
  await request({
    op: "save",
    data: state.data,
    featureTree: true,
    revision: old.revision,
  });
  const upgraded = await request({ op: "read" });
  const tree = indexTree(upgraded.data.projects[0]);
  assert.equal(tree.byId.get(original.id).depth, 2);
  assert.deepEqual(tree.byId.get(original.id).task, original);
  assert.deepEqual(upgraded.members, old.members);
  assert.deepEqual(upgraded.history.slice(1), old.history);
  const slots = (d) =>
    new Map(Array.from(analyze(d).items, ([id, item]) => [id, item.slots]));
  assert.deepEqual(slots(upgraded.data), slots(old.data));
});

test("首次承诺升级按组和编号从旧快照回填，失败重试与重复启动不改动历史", async (t) => {
  const file = fixture(t);
  const old = new DatabaseSync(file);
  old.exec("CREATE TABLE applied(name TEXT PRIMARY KEY)");
  for (const name of [
    "0000_first_vance_astro.sql",
    "0001_absent_agent_brand.sql",
  ]) {
    old.exec(
      readFileSync(new URL("../drizzle/" + name, import.meta.url), "utf8"),
    );
    old.prepare("INSERT INTO applied VALUES (?)").run(name);
  }
  function plan(baseline) {
    return JSON.stringify({
      people: [],
      calendar: {},
      projects: [
        {
          id: "p",
          rootTasks: [{ id: "r", baseline }],
          features: [{ id: "f", baseline, tasks: [{ id: "t", baseline }] }],
        },
      ],
    });
  }
  const insert = old.prepare("INSERT INTO teams VALUES (?,?,7,?,'[]','[]')");
  insert.run("a", "甲", plan("2027-01-15"));
  insert.run("b", "乙", plan("2027-01-16"));
  old
    .prepare("INSERT INTO plan_versions VALUES ('a',1,?,'甲',0,'旧承诺')")
    .run(plan("2027-01-20"));
  const history = old
    .prepare("SELECT * FROM plan_versions ORDER BY team, revision")
    .all();
  old.exec("CREATE TABLE first_baselines (placeholder TEXT)");
  old.close();
  assert.throws(() => connect(file), /already exists/);
  const repair = new DatabaseSync(file);
  assert.equal(repair.prepare("SELECT count(*) n FROM applied").get().n, 2);
  repair.exec("DROP TABLE first_baselines");
  repair.close();
  for (let i = 0; i < 2; i++) {
    const db = connect(file);
    try {
      assert.deepEqual(
        await db.all("SELECT * FROM plan_versions ORDER BY team, revision"),
        history,
      );
      const rows = await db.all(
        "SELECT team, node, revision, baseline FROM first_baselines ORDER BY team, node",
      );
      assert.deepEqual(rows.map(Object.values), [
        ...["f", "r", "t"].map((id) => ["a", id, 1, "2027-01-20"]),
        ...["f", "r", "t"].map((id) => ["b", id, 7, "2027-01-16"]),
      ]);
    } finally {
      db.close();
    }
  }
});

test("已有计划升级时仅存当时数据，重启不重复建档，不变更编号、权限或版本", async (t) => {
  const file = fixture(t);
  const old = new DatabaseSync(file);
  const initial = "0000_first_vance_astro.sql";
  old.exec(
    readFileSync(new URL("../drizzle/" + initial, import.meta.url), "utf8"),
  );
  old.exec("CREATE TABLE applied(name TEXT PRIMARY KEY)");
  old.prepare("INSERT INTO applied VALUES (?)").run(initial);
  const data = JSON.stringify({ projects: [], people: [], calendar: {} });
  const members = JSON.stringify([
    { id: "original", name: "甲", manager: true, projects: [] },
  ]);
  old
    .prepare("INSERT INTO teams VALUES ('legacy','原名',18,?,?,'[]')")
    .run(data, members);
  old.close();
  for (let i = 0; i < 2; i++) {
    const db = connect(file);
    try {
      const rows = await db.all(
        "SELECT team, revision, data FROM plan_versions",
      );
      assert.equal(rows.length, 1);
      assert.equal(rows[0].team, "legacy");
      assert.equal(rows[0].revision, 18);
      assert.equal(rows[0].data, data);
      const team = await db.one("SELECT * FROM teams WHERE id='legacy'");
      assert.equal(team.members, members);
      assert.equal(team.revision, 18);
    } finally {
      db.close();
    }
  }
});

test("已保存的旧项目升级资源排期后连续重启，保留原快照、账号授权和曲线", async (t) => {
  const { handle } = await import("../src/server/service.ts");
  const file = fixture(t);
  async function call(op, body = {}, status = 200) {
    const db = connect(file);
    try {
      const response = await handle(
        db,
        { id: "a", name: "管理员" },
        { op, ...body },
        "",
      );
      const value = await response.json();
      assert.equal(response.status, status, value.error);
      return value;
    } finally {
      db.close();
    }
  }
  const old = await call("read");
  const data = structuredClone(old.data);
  const p = data.projects[0];
  const original = p.features[0].tasks[0];
  original.owner = "";
  original.profile = [0.1, 0, null];
  p.overheads = [
    {
      id: "support",
      owner: "p0",
      name: "看护",
      scope: "project",
      mode: "rate",
      rate: 0.1,
    },
  ];
  const saved = await call("save", {
    data,
    revision: old.revision,
    resources: true,
    planning: true,
    featureTree: true,
    dependencyTree: true,
  });
  for (let n = 0; n < 2; n++) {
    const next = await call("read");
    assert.deepEqual(next.data, data);
    assert.deepEqual(next.members, old.members);
    assert.equal(next.revision, saved.revision);
    await call(
      "save",
      {
        data: old.data,
        revision: next.revision,
        featureTree: true,
        planning: true,
        dependencyTree: true,
      },
      409,
    );
  }
  assert.deepEqual(
    (await call("version", { revision: old.revision })).data,
    old.data,
  );
  assert.deepEqual(
    (await call("version", { revision: saved.revision })).data,
    data,
  );
});
