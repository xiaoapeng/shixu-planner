import test from "node:test";
import assert from "node:assert/strict";
import { connect } from "../portable/sqlite.mjs";
import { handle } from "../src/server/service.ts";

const admin = { id: "owner", name: "甲" };
const editor = { id: "editor", name: "乙" };
async function setup(t) {
  const db = connect();
  t.after(() => db.close());
  async function call(op, args = {}, user = admin, session = "") {
    const r = await handle(db, user, { op, ...args }, session);
    return {
      ...(await r.json()),
      status: r.status,
      session: r.headers.get("set-cookie")?.split(";")[0].slice(3),
    };
  }
  const plan = await call("read");
  const leaf = {
    id: "leaf",
    name: "排期",
    owner: "p0",
    start: "2022-01-04",
    rate: 1,
    days: 2,
    actual: "2022-01-05",
    kind: "研发",
    order: 3,
  };
  const data = structuredClone(plan.data);
  const p = data.projects[0];
  p.features = [
    { id: "child", name: "模块", color: 0, parentId: "parent", tasks: [leaf] },
    {
      id: "parent",
      name: "需求",
      color: 1,
      kind: "大版本",
      order: 4,
      owner: "p1",
      tasks: [],
    },
  ];
  p.rootTasks = [{ ...leaf, id: "loose", name: "上线", days: 1 }];
  return { call, plan, data, p };
}

test("完整读写、轮询声明特性树能力，根任务与深层叶子各统计一次，兼容旧项目", async (t) => {
  const { call, plan, data, p } = await setup(t);
  assert.equal(plan.featureTree, true);
  p.features[1].baseline = "2022-01-04";
  p.features[0].tasks[0].baseline = "2022-01-04";
  const saved = await call("save", {
    group: "demo",
    restorePlan: true,
    revision: plan.revision,
    data,
    featureTree: true,
  });
  assert.equal(saved.status, 200);
  assert.deepEqual(saved.data.projects[0], p);
  const poll = await call("poll", { revision: plan.revision });
  assert.equal(poll.featureTree, true);
  const result = await call("report", { project: p.id });
  const project = result.projects[0];
  assert.deepEqual(
    project.rootTasks.map((t) => t.id),
    ["loose"],
  );
  assert.deepEqual(
    project.features.flatMap((f) => f.tasks.map((t) => t.id)),
    ["leaf"],
  );
  const parent = project.features.find((f) => f.id === "parent");
  assert.equal(parent.kind, "大版本");
  assert.equal(parent.owner, "p1");
  assert.equal(parent.end, "2022-01-05");
  assert.equal(parent.actual, "2022-01-05");
  assert.equal(parent.baseline, "");
  assert.equal(parent.delta, null);
  assert.equal(project.effort.length, 1);
  assert.equal(project.effort[0].days, 3);
  assert.equal(
    (await call("save", { revision: saved.revision, data: plan.data })).status,
    409,
  );
  assert.equal(
    (await call("save", { revision: plan.revision, data, featureTree: true }))
      .status,
    409,
  );
  assert.equal((await call("read")).revision, saved.revision);
  const ops = [
    {
      op: "set",
      path: ["projects", p.id, "features", "child", "parentId"],
      value: "",
    },
    {
      op: "set",
      path: ["projects", p.id, "features", "parent", "parentId"],
      value: "child",
    },
    {
      op: "set",
      path: ["projects", p.id, "rootTasks", "loose", "rate"],
      value: 0.5,
    },
  ];
  const reparented = await call("batch", { ops, revision: saved.revision });
  assert.equal(reparented.status, 200);
  const changed = (await call("read")).data.projects[0];
  assert.equal(changed.features[1].parentId, "child");
  assert.equal(changed.rootTasks[0].rate, 0.5);
  assert.equal(changed.rootTasks[0].kind, p.rootTasks[0].kind);
});

test("批修改首设可选字段、重挂和根任务，预览不写，过期版本整批拒绝", async (t) => {
  const { call, plan, p } = await setup(t);
  const root = ["projects", p.id, "rootTasks"];
  const feature = ["projects", p.id, "features", "a"];
  const ops = [
    { op: "append", path: root, value: p.rootTasks[0] },
    { op: "set", path: [...feature, "kind"], value: "业务线" },
    { op: "set", path: [...feature, "owner"], value: "p1" },
    { op: "set", path: [...feature, "order"], value: 2 },
    { op: "set", path: [...feature, "tasks", "at0", "kind"], value: "设计" },
    { op: "set", path: [...root, "loose", "description"], value: "内容" },
  ];
  for (const op of ["preview", "batch"]) {
    const manual = {
      op: "set",
      path: [...feature, "baseline"],
      value: "2022-01-04",
    };
    const denied = await call(op, {
      ops: [...ops, manual],
      revision: plan.revision,
    });
    assert.equal(denied.status, 409);
    assert.deepEqual((await call("read")).data, plan.data);
  }
  const preview = await call("preview", { ops });
  assert.equal(preview.status, 200);
  assert.equal(preview.projects[0].rootTasks[0].description, "内容");
  assert.deepEqual((await call("read")).data, plan.data);
  assert.equal(
    (await call("batch", { ops, revision: plan.revision })).status,
    200,
  );
  const state = await call("read");
  assert.equal(state.data.projects[0].features[0].kind, "业务线");
  assert.equal(
    (
      await call("batch", {
        ops: [{ op: "remove", path: [...root, "loose"] }],
        revision: plan.revision,
      })
    ).status,
    409,
  );
  assert.equal((await call("read")).data.projects[0].rootTasks.length, 1);
});

test("拒绝环、跨项目、叶作父、无效负责人、重复编号及畸形导入", async (t) => {
  const { call, plan, data } = await setup(t);
  for (const bad of [
    (p) => (p.features[1].parentId = "child"),
    (p) => (p.features[0].parentId = "missing"),
    (p, d) => (p.features[0].parentId = d.projects[1].features[0].id),
    (p) => (p.features[0].parentId = "loose"),
    (p) => (p.features[1].owner = "unknown"),
    (p) => (p.features[1].baseline = "2027-02-30"),
    (p) => (p.features[1].kind = "  "),
    (p) => (p.features[1].order = -1),
    (p) => (p.rootTasks[0].kind = "x".repeat(21)),
    (p) => (p.rootTasks[0].order = Number.MAX_SAFE_INTEGER + 1),
    (p) => (p.rootTasks[0].id = "leaf"),
    (p) => (p.rootTasks[0].owner = ""),
    (p) => (p.rootTasks[0].days = 0),
    (p) => (p.rootTasks[0].profile = [2]),
    (p) => (p.rootTasks[0].actual = "2099-12-31"),
    (p) => (p.rootTasks[0].parentId = "parent"),
    (p) => (p.rootTasks[0].tasks = []),
    (p) => (p.rootTasks = {}),
    (p) =>
      (p.features = Array.from({ length: 34 }, (_, i) => ({
        id: "n" + i,
        name: "超深",
        color: 0,
        tasks: [],
        parentId: i ? "n" + (i - 1) : "",
      }))),
  ]) {
    const candidate = structuredClone(data);
    bad(candidate.projects[0], candidate);
    assert.equal(
      (
        await call("save", {
          data: candidate,
          revision: plan.revision,
          featureTree: true,
        })
      ).status,
      400,
      String(bad),
    );
  }
  assert.deepEqual((await call("read")).data, plan.data);
});

test("项目编辑者可更新本项目树，不能跨项目覆盖或越权批修改", async (t) => {
  const { call, data, p } = await setup(t);
  const { session } = await call("unlock", { password: crypto.randomUUID() });
  const joined = await call("join", {}, editor);
  const granted = await call(
    "grant",
    { id: editor.id, revision: joined.revision, projects: [p.id] },
    admin,
    session,
  );
  const stored = await call(
    "save",
    { revision: granted.revision, featureTree: true, data },
    editor,
  );
  assert.equal(stored.status, 200);
  const retry = await call(
    "save",
    { revision: granted.revision, featureTree: true, data },
    editor,
  );
  assert.equal(retry.status, 409);
  const args = {
    revision: stored.revision,
    featureTree: true,
    data: structuredClone(data),
  };
  args.data.projects[1].rootTasks = [{ ...p.rootTasks[0], id: "new-leaf" }];
  assert.equal((await call("save", args, editor)).status, 403);
  const ops = [
    {
      op: "set",
      path: [
        "projects",
        data.projects[1].id,
        "features",
        data.projects[1].features[0].id,
        "parentId",
      ],
      value: "",
    },
  ];
  assert.equal(
    (await call("batch", { revision: stored.revision, ops }, editor)).status,
    403,
  );
  assert.equal((await call("read")).revision, stored.revision);
});

test("跨组引用、悬空删除和畸形批处理不会部分修改特性树", async (t) => {
  const { call, plan } = await setup(t);
  const path = ["projects", "alpha", "features"];
  const ops = [
    { op: "set", path: [...path, "a", "parentId"], value: "b" },
    { op: "set", path: [...path, "a", "tasks", "at0", "order"], value: 1 },
  ];
  for (const bad of [
    { op: "remove", path: [...path, "b"] },
    { op: "set", path: [...path, "a", "parentId"] },
    { op: "set", path: [...path, "b", "parentId"], value: "a" },
    { op: "set", path: [...path, "b", "parentId"], value: "e" },
    { op: "set", path: [...path, "a", "tasks", "at0", "order"], value: 0.5 },
    { op: "set", path: [...path, "a", "tasks", "at0", "parentId"], value: "b" },
  ]) {
    const args = { ops: [...ops, bad], revision: plan.revision };
    assert.equal((await call("preview", args)).status, 400);
    assert.equal((await call("batch", args)).status, 400);
  }
  assert.equal(
    (await call("save", { revision: plan.revision, data: plan.data })).status,
    200,
  );
});
