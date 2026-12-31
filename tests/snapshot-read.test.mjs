import test from "node:test";
import assert from "node:assert/strict";
import { connect } from "../portable/sqlite.mjs";
import { handle } from "../src/server/service.ts";

function fixture(t) {
  const store = connect();
  t.after(() => store.close());
  const user = { id: "owner", name: "编辑" };
  const stats = { bytes: 0, rows: 0 };
  const all = store.all;
  store.all = async (sql, ...params) => {
    const rows = await all(sql, ...params);
    if (sql.includes("plan_versions"))
      for (const row of rows) {
        stats.rows++;
        stats.bytes += Buffer.byteLength(row.data ?? "");
      }
    return rows;
  };
  async function call(op, body = {}, status = 200, viewer = user) {
    const result = await handle(
      store.scoped(),
      viewer,
      {
        group: "demo",
        op,
        planning: true,
        featureTree: true,
        dependencyTree: true,
        dualDelivery: true,
        resources: true,
        workSummary: true,
        ...body,
      },
      "",
    );
    const x = await result.json();
    assert.equal(result.status, status, x.error);
    return x;
  }
  return { store, stats, call };
}

test("热读只核实所选快照版本，改期与新任务仍重新匹配，版本详情可以仅取当前项目", async (t) => {
  const { stats, call } = fixture(t);
  const { data, revision } = await call("read");
  const [p, q] = data.projects;
  for (const project of [p, q])
    project.review = { original: revision, baseline: revision };
  const chosen = await call("save", { data, revision });
  assert.equal(stats.rows, 1);
  assert.ok(stats.bytes > 0);
  stats.bytes = 0;
  const again = await call("read");
  assert.deepEqual(again.baselines, chosen.baselines);
  assert.equal(stats.bytes, 0, "命中后不再传输整组历史 JSON");
  assert.equal(again.baselines.alpha.original.to, p.to);
  p.features[0].tasks.push({
    id: "extra",
    name: "新增",
    start: "",
    rate: 1,
    days: 1,
    owner: "",
  });
  const changed = await call("save", { data, revision: chosen.revision });
  assert.equal(changed.baselines.alpha.original.nodes.extra.relation, "added");
  assert.equal(stats.bytes, 0);
  p.review.baseline = changed.revision;
  const updated = await call("save", { data, revision: changed.revision });
  assert.equal(updated.baselines.alpha.approved.nodes.extra.relation, "same");
  assert.equal(updated.baselines.alpha.original.nodes.extra.relation, "added");
  const full = await call("version", { revision });
  assert.equal(full.projectOwners, undefined);
  const part = await call("version", { revision, project: p.id });
  assert.deepEqual(part.data, {
    projects: [full.data.projects[0]],
    calendar: full.data.calendar,
    people: [],
  });
  await call("version", { revision, project: "missing" }, 404);
  await call("version", { revision, project: [] }, 400);
  const denied = await call("version", { revision, project: p.id }, 403, {
    id: "stranger",
    name: "未入组",
  });
  assert.equal(denied.projectOwners, undefined);
  assert.equal(denied.data, undefined);
  await call("read", {}, 403, { id: "stranger", name: "未入组" });
});

test("项目快照仅返回当时执行项与公共投入的负责人编号、姓名，改名或移除后仍可核对", async (t) => {
  const { call, stats } = fixture(t);
  const { data, revision } = await call("read");
  const project = data.projects[1];
  const feature = project.features[0];
  feature.owner = "p7";
  for (const task of feature.tasks) task.owner = "p2";
  data.people.push({ ...data.people[0], id: "idle", name: "未参与" });
  data.people.push({ ...data.people[6], id: "former", name: "原成员" });
  project.rootTasks = [
    { ...feature.tasks[0], id: "root", owner: "former", start: "" },
  ];
  project.overheads = [
    {
      id: "guard",
      name: "看护",
      owner: "p3",
      scope: "project",
      mode: "rate",
      rate: 0.1,
    },
  ];
  const base = await call("save", { revision, data });
  project.review = { original: base.revision };
  data.people[2].name = "改名后";
  project.rootTasks[0].owner = "";
  data.people.pop();
  const now = await call("save", { revision: base.revision, data });
  const viewer = { id: "viewer", name: "组内只读" };
  await call("join", {}, 200, viewer);
  stats.bytes = 0;
  const old = await call(
    "version",
    { revision: base.revision, project: project.id },
    200,
    viewer,
  );
  assert.equal(stats.bytes, 0, "沿用立项快照缓存");
  assert.deepEqual(old.projectOwners, [
    { id: "p2", name: "周宁" },
    { id: "p3", name: "许然" },
    { id: "former", name: "原成员" },
  ]);
  const current = await call("version", {
    revision: now.revision,
    project: project.id,
  });
  assert.deepEqual(current.projectOwners, [
    { id: "p2", name: "改名后" },
    { id: "p3", name: "许然" },
  ]);
});

test("基线缓存按数据库与站点代次隔离，同号快照不存在时拒绝沿用旧值", async (t) => {
  const a = fixture(t),
    b = fixture(t);
  for (const fixture of [a, b]) {
    const { data, revision } = await fixture.call("read");
    data.projects[0].review = { original: 1 };
    await fixture.call("save", { data, revision });
    assert.ok(fixture.stats.bytes > 0);
  }
  a.stats.bytes = 0;
  await a.store.write(
    "INSERT OR REPLACE INTO security VALUES ('site-generation','next',0)",
  );
  await a.call("read");
  assert.ok(a.stats.bytes > 0);
  await a.store.write(
    "DELETE FROM plan_versions WHERE team='demo' AND revision=1",
  );
  await a.call("read", {}, 400);
  await b.call("read");
});
