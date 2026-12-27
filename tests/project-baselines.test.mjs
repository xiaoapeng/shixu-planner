import test from "node:test";
import assert from "node:assert/strict";
import { connect } from "../portable/sqlite.mjs";
import { handle } from "../src/server/service.ts";
import { sample } from "../src/domain/sample.ts";
import {
  indexTree,
  splitNode,
  moveNode,
  removeNode,
} from "../src/domain/tree.ts";
import { splitEffort, makeLeaf } from "../src/domain/treeActions.ts";
import {
  analyze,
  deliveryDates,
  schedule,
  releaseDates,
} from "../src/domain/plan.ts";

const domain = () => import("../src/domain/baselines.ts");
const owner = { id: "owner", name: "项目经理" },
  guest = { id: "guest", name: "只读" };
const flags = {
  planning: true,
  featureTree: true,
  dependencyTree: true,
  resources: true,
  dualDelivery: true,
};
const leaf = (d) => d.projects[0].features[0].tasks[0];
function setup(t) {
  const db = connect();
  t.after(() => db.close());
  return async function call(op, args = {}, status = 200, user = owner) {
    const r = await handle(
      db,
      user,
      { ...flags, op, group: "demo", ...args },
      "",
    );
    const x = await r.json();
    assert.equal(r.status, status, op + " " + (x.error || ""));
    return x;
  };
}

test("项目基线按历史排期和日历推导，立项、批准、当前计划与历史手填值相互独立", async (t) => {
  const call = setup(t);
  const { data, revision } = await call("read");
  const p = data.projects[0],
    task = leaf(data);
  task.start = "2027-01-04";
  task.days = 3;
  task.rate = 1;
  task.delivery = {
    testDays: 2,
    repair: 1,
    unit: "work",
    strategy: "parallel",
  };
  task.baseline = "2027-02-20";
  task.delivery.releaseBaseline = "2027-02-10";
  const restored = await call("save", { revision, data, restorePlan: true });
  const before = await call("report");
  assert.equal(leaf(before).baseline, "");
  assert.equal(leaf(before).delta, null);
  p.review = { original: restored.revision, baseline: restored.revision };
  task.start = "2027-01-05";
  data.calendar["2027-01-08"] = false;
  const next = await call("save", { revision: restored.revision, data });
  const { projectBaseline, baselineNode } = await domain();
  const base = projectBaseline(next, p);
  assert.equal(base.revision, restored.revision);
  assert.equal(baselineNode(base, task.id).release, "2027-01-05");
  assert.equal(baselineNode(base, task.id).due, "2027-01-07");
  assert.equal(leaf(next.data).baseline, "2027-02-20");
  assert.equal(
    (await call("version", { revision: restored.revision })).data.projects[0]
      .review,
    undefined,
  );
  const item = leaf(await call("report"));
  assert.equal(item.baseline, "2027-01-07");
  assert.equal(item.end, "2027-01-11");
  assert.equal(item.delta, 2);
  assert.equal(item.delivery.releaseBaseline, "2027-01-05");
  assert.equal(item.releaseDelta, 1);
  p.review.baseline = next.revision;
  const approved = await call("save", { data, revision: next.revision });
  assert.equal(projectBaseline(approved, p).revision, next.revision);
  assert.equal(projectBaseline(approved, p, true).revision, restored.revision);
  assert.equal(leaf(await call("report")).delta, 0);
  assert.deepEqual((await call("read")).baselines, approved.baselines);
  const preview = await call("preview", {
    revision: approved.revision,
    ops: [
      {
        op: "set",
        path: ["projects", p.id, "features", "a", "tasks", task.id, "start"],
        value: "2027-01-06",
      },
    ],
  });
  assert.equal(leaf(preview).baseline, "2027-01-11");
  assert.equal(leaf(preview).delta, 1);
  assert.equal((await call("read")).revision, approved.revision);
});

test("旧客户端、批处理、无权限账号不能改写历史特性承诺或清空立项，错误版本不产生快照", async (t) => {
  const call = setup(t);
  const { data } = await call("read");
  const { revision } = await call("join", {}, 200, guest);
  const p = data.projects[0];
  p.review = { original: 1, baseline: 1 };
  await call("save", { data, revision }, 403, guest);
  await call("save", { data, revision: 1 }, 409);
  const ok = await call("save", { data, revision });
  const rev = ok.revision;
  for (const review of [
    undefined,
    { baseline: 1 },
    { original: rev, baseline: rev },
    { original: 1, baseline: 999 },
  ]) {
    p.review = review;
    await call("save", { data, revision: rev }, 400);
  }
  p.review = ok.data.projects[0].review;
  leaf(data).baseline = "2027-01-08";
  await call("save", { data, revision: rev }, 409);
  const ops = [
    {
      op: "set",
      path: ["projects", "alpha", "features", "a", "tasks", "at0", "baseline"],
      value: "2027-01-15",
    },
  ];
  for (const op of ["preview", "batch"])
    await call(op, { ops, revision: rev }, 409);
  assert.deepEqual((await call("read")).data, ok.data);
  assert.equal((await call("versions")).versions.length, 2);
});

test("拆分、移动、合并保留关联，新增工作及原本未排期项不制造基线，历史日期不会污染保存", async () => {
  const { deriveBaseline, baselineNode, withBaseline } = await domain();
  const snapshot = sample();
  const t = leaf(snapshot);
  const current = structuredClone(snapshot);
  const p = current.projects[0];
  const due = schedule(t, snapshot.calendar).end;
  const at = (id) => baselineNode(deriveBaseline(snapshot, p, 1), id);
  const split = splitEffort(p, t.id, ["one", "two"], 1, snapshot.calendar);
  assert.equal(at("one").relation, "split");
  assert.equal(at("two").source, t.id);
  assert.equal(at(t.id).due, due);
  split.tasks.push({ ...t, id: "extra" });
  assert.equal(at("extra").relation, "added");
  moveNode(p, "one", "b");
  assert.equal(at("one").source, t.id);
  assert.equal(at("extra").due, "");
  const promoted = structuredClone(snapshot.projects[0]);
  const inherited = splitNode(promoted, t.id, "child");
  const original = deriveBaseline(snapshot, promoted, 1);
  assert.equal(baselineNode(original, "child").relation, "inherited");
  const merged = structuredClone(promoted);
  makeLeaf(merged, t.id, 1);
  const base = deriveBaseline({ ...snapshot, projects: [promoted] }, merged, 2);
  assert.equal(baselineNode(base, t.id).source, inherited.tasks[0].id);
  assert.equal(baselineNode(base, t.id).due, due);
  const old = analyze(snapshot).items.get(t.id);
  const display = withBaseline(old, base);
  assert.equal(display.task.baseline, due);
  assert.equal(old.task.baseline, undefined);
  assert.equal(deliveryDates([display], {}, "").baseline, "");
  assert.equal(releaseDates([display], {}, "").baseline, "");
  const unscheduled = indexTree(snapshot.projects[0]).rows.find(
    (n) => n.task && !n.task.start,
  );
  if (unscheduled) assert.equal(at(unscheduled.id).due, "");
});

test("继承项删除后，同级新工作不能接管旧承诺。旧记录仅在排期事实吻合时识别", async () => {
  const { deriveBaseline } = await domain();
  const { reviewProject } = await import("../src/domain/retrospective.ts");
  const old = sample();
  const current = structuredClone(old),
    p = current.projects[0];
  const branch = splitNode(p, "at0", "originalChild");
  const sub = branch.tasks[0];
  delete sub.splitFrom;
  assert.equal(deriveBaseline(old, p, 1).nodes.originalChild.source, "at0");
  branch.tasks = [{ ...sub, name: "独立工作", id: "extra", days: 7 }];
  const result = reviewProject(current, p.id, [], old);
  assert.equal(deriveBaseline(old, p, 1).nodes.extra.relation, "added");
  assert.equal(result.added, 7);
  assert.equal(result.removed, leaf(old).days);
});

test("保存继承和合并时保留历史日期，禁止篡改来源，允许原样撤销", async (t) => {
  const call = setup(t);
  const { data, revision } = await call("read");
  leaf(data).baseline = "2027-02-20";
  const imported = await call("save", { data, revision, restorePlan: true });
  const p = data.projects[0];
  p.review = { original: imported.revision };
  splitNode(p, "at0", "sub");
  const split = await call("save", { data, revision: imported.revision });
  assert.equal(split.baselines.alpha.original.nodes.sub.source, "at0");
  p.review.baseline = split.revision;
  const pinned = await call("save", { data, revision: split.revision });
  makeLeaf(p, "at0", 2);
  const merged = await call("save", { data, revision: pinned.revision });
  assert.equal(merged.baselines.alpha.approved.nodes.at0.source, "sub");
  const task = indexTree(p).byId.get("at0").task;
  assert.equal(task.baseline, "2027-02-20");
  delete task.mergedFrom;
  await call("save", { data, revision: merged.revision }, 409);
  const undo = await call("save", {
    data: pinned.data,
    revision: merged.revision,
  });
  assert.deepEqual(undo.baselines, pinned.baselines);
  assert.deepEqual(
    (await call("version", { revision: merged.revision })).data,
    merged.data,
  );
});

test("授权后站点换代，拒绝跨代读取同编号快照", async (t) => {
  const db = connect();
  t.after(() => db.close());
  const request = (op, args = {}) =>
    handle(db, owner, { ...flags, op, group: "demo", ...args }, "");
  const { data, revision } = await (await request("read")).json();
  data.projects[0].review = { original: revision };
  assert.equal((await request("save", { data, revision })).status, 200);
  const all = db.all.bind(db);
  db.all = async (sql, ...params) => {
    if (sql.includes("plan_versions"))
      await db.write(
        "INSERT OR REPLACE INTO security (id,value,expiry) VALUES ('site-generation','changed',0)",
      );
    return all(sql, ...params);
  };
  assert.equal((await request("read")).status, 409);
});

test("旧快照字段顺序不同，删除含历史日期的特性仍能撤销", async (t) => {
  const db = connect();
  t.after(() => db.close());
  const request = (op, args = {}) =>
    handle(db, owner, { ...flags, op, group: "demo", ...args }, "");
  const { data } = await (await request("read")).json();
  data.projects[0].features[0].tasks[0] = {
    baseline: "2027-02-20",
    ...leaf(data),
  };
  await db.write(
    "UPDATE teams SET data=?,history=?,revision=revision+1 WHERE id='demo'",
    JSON.stringify(data),
    JSON.stringify([{ at: 1, by: "owner", action: "旧版" }]),
  );
  const next = structuredClone(data);
  removeNode(next.projects[0], "at0");
  const deleted = await request("save", { data: next, revision: 2 });
  assert.equal(deleted.status, 200);
  const undo = await request("save", { data, revision: 3 });
  assert.equal(undo.status, 200);
  assert.equal(leaf((await undo.json()).data).baseline, "2027-02-20");
});
