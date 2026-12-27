import test from "node:test";
import assert from "node:assert/strict";
import { connect } from "../portable/sqlite.mjs";
import { handle } from "../src/server/service.ts";
import { validate } from "../src/server/validate.ts";
const admin = { id: "owner", name: "甲" },
  reader = { id: "guest", name: "乙" };
const dual = { repair: 1, testDays: 4, unit: "work", strategy: "parallel" };
const flags = {
  featureTree: true,
  planning: true,
  dependencyTree: true,
  resources: true,
  dualDelivery: true,
};
function fixture(t) {
  const db = connect();
  t.after(() => db.close());
  return async (op, params = {}, actor = admin) => {
    const r = await handle(
      db,
      actor,
      { op, group: "demo", ...flags, ...params },
      "",
    );
    return { ...(await r.json()), status: r.status };
  };
}
test("双阶段与复盘 · 旧计划原样读取，新计划拒绝旧客户端覆盖和越权/过期保存", async (t) => {
  const call = fixture(t),
    old = await call("read");
  const { revision } = await call("join", {}, reader);
  const data = structuredClone(old.data),
    p = data.projects[0];
  p.dualDefault = true;
  p.review = { original: 1, baseline: 1 };
  p.features[0].tasks[0].delivery = { ...dual };
  const input = { data, revision };
  assert.equal((await call("save", input, reader)).status, 403);
  assert.equal(
    (await call("save", { ...input, dualDelivery: false })).status,
    400,
  );
  const resp = await call("save", input);
  assert.equal(resp.status, 200, resp.error);
  assert.equal(resp.dualDelivery, true);
  assert.deepEqual(resp.data, data);
  assert.equal((await call("save", input)).status, 409);
  for (const op of ["save", "batch", "preview", "publish"])
    assert.equal(
      (
        await call(op, {
          revision: resp.revision,
          data: old.data,
          dualDelivery: undefined,
        })
      ).status,
      409,
    );
  const { projects } = await call("report");
  const item = projects[0].features[0].tasks[0];
  assert.ok(item.release && item.end > item.release);
  assert.equal(
    item.repairSlots.reduce((n, s) => n + s.load, 0),
    1,
  );
  assert.deepEqual((await call("version", { revision: 1 })).data, old.data);
});
test("复盘基线只能引用本组包含该项目的快照，拒绝畸形配置与未来交付", async (t) => {
  const call = fixture(t),
    { data, revision } = await call("read");
  const p = data.projects[0];
  for (const review of [
    { baseline: 9000 },
    { original: -1 },
    { actual: "2099-01-01" },
    { original: 1, baseline: 0 },
    { foo: true },
  ]) {
    p.review = review;
    assert.equal((await call("save", { data, revision })).status, 400);
  }
  p.review = { baseline: 1, original: 1 };
  p.id = "different";
  assert.equal((await call("save", { data, revision })).status, 400);
  assert.equal((await call("read")).revision, revision);
});
test("双阶段 · 非法预算、状态、准出日期、依赖节点和修复波形不得保存", async (t) => {
  const call = fixture(t),
    { data } = await call("read");
  const task = data.projects[0].features[0].tasks[0];
  task.delivery = dual;
  validate(data);
  for (const bad of [
    { repair: task.days },
    { repair: -1 },
    { testDays: 0 },
    { testDays: 366 },
    { unit: "bad" },
    { profile: [1] },
    { strategy: "custom", profile: [0.99] },
    { strategy: "custom", profile: [2] },
    { repairing: true },
    { actual: "2099-01-01" },
  ]) {
    task.delivery = { ...dual, ...bad };
    assert.throws(() => validate(data));
  }
  task.delivery = { ...dual, actual: "2024-02-01" };
  task.actual = "2024-01-01";
  assert.throws(() => validate(data));
  delete task.actual;
  task.delivery = dual;
  task.predecessors = [{ id: "at1", lag: 0, type: "SS", gate: "release" }];
  assert.throws(() => validate(data));
});
test("提前准出可释放未来开发占用，修复单独释放；预算不变，锁定和冻结不能绕过", async (t) => {
  const { analyze, key } = await import("../src/domain/plan.ts");
  const { protectionError } = await import("../src/domain/protection.ts");
  const call = fixture(t),
    { data } = await call("read");
  const p = data.projects[0],
    task = p.features[0].tasks[0];
  task.delivery = { ...dual, actual: "2026-01-01" };
  task.start = "2027-02-22";
  task.days = 3;
  task.rate = 1;
  const initial = structuredClone(data);
  task.delivery.freeDevelopment = "2026-01-01";
  const a = analyze(data),
    item = a.items.get(task.id);
  assert.equal(item.task.days, 3);
  assert.ok(
    !a.cells
      .get(key(task.owner, item.start))
      ?.items.some((r) => r.item.task.id === task.id),
  );
  assert.equal(
    a.cells.get(key(task.owner, item.repairSlots[0].day)).used,
    0.25,
  );
  task.actual = "2026-02-01";
  task.delivery.freeRepair = "2026-02-01";
  validate(data);
  assert.ok(!analyze(data).cells.get(key(task.owner, item.repairSlots[0].day)));
  initial.projects[0].freezeUntil = "2027-03-01";
  assert.ok(protectionError(initial, data));
  delete initial.projects[0].freezeUntil;
  initial.projects[0].features[0].tasks[0].locked = true;
  assert.ok(protectionError(initial, data));
});
test("项目投入核对须由编辑者操作，缺报、过期、越权和多余字段被拒绝，修正后重新核对", async (t) => {
  const call = fixture(t);
  const { data } = await call("read");
  const joined = await call("join", {}, reader);
  const p = data.projects[0],
    task = p.features[0].tasks[0];
  p.features = [];
  p.rootTasks = [task];
  task.actual = "2025-01-08";
  p.review = { original: 1, baseline: 1, actual: "2025-01-12" };
  const saved = await call("save", { revision: joined.revision, data });
  assert.equal(saved.status, 200, saved.error);
  const args = { viewer: admin.id, project: p.id, revision: saved.revision };
  assert.equal((await call("verifyEffort", args)).status, 400);
  const entry = {
    viewer: admin.id,
    task: task.id,
    stage: "development",
    day: "2025-01-08",
    days: 1,
  };
  const logged = await call("logEffort", {
    ...entry,
    revision: saved.revision,
  });
  assert.equal(logged.status, 200);
  assert.equal((await call("verifyEffort", args)).status, 409);
  args.revision = logged.revision;
  assert.equal(
    (await call("verifyEffort", { ...args, viewer: reader.id }, reader)).status,
    403,
  );
  assert.equal(
    (await call("verifyEffort", { ...args, by: "假冒" })).status,
    400,
  );
  const reviewed = await call("verifyEffort", args);
  assert.equal(reviewed.status, 200, reviewed.error);
  assert.equal(reviewed.work.events.at(-1).action, "核对项目投入");
  const corrected = await call("logEffort", {
    ...entry,
    days: 2,
    revision: reviewed.revision,
  });
  assert.notEqual(corrected.work.events.at(-1).action, "核对项目投入");
  const replaced = structuredClone(corrected.data);
  replaced.projects[0].review.original = saved.revision;
  replaced.projects[0].review.baseline = saved.revision;
  assert.equal(
    (await call("save", { revision: corrected.revision, data: replaced }))
      .status,
    400,
  );
});
