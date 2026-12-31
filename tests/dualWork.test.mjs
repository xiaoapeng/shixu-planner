import test from "node:test";
import assert from "node:assert/strict";
import { connect } from "../portable/sqlite.mjs";
import { handle } from "../src/server/service.ts";
import { phoneRequest } from "../portable/access.mjs";
import { add } from "../src/domain/plan.ts";
import { today } from "../src/runtime.ts";
import { executionLabel } from "../src/domain/execution.ts";

const owner = { id: "lead", name: "组管" };
const dev = { id: "member-1", name: "研发" };
const viewer = { id: "member-2", name: "旁观" };
const day = today();
const flags = {
  planning: true,
  dependencyTree: true,
  featureTree: true,
  resources: true,
  dualDelivery: true,
};
const log = { task: "at1", stage: "development", days: 0.5, day };
const change = { task: "at1", day, step: "release" };
async function setup(t) {
  const db = connect();
  t.after(() => db.close());
  let revision;
  async function call(user, op, body = {}, status = 200, phone = false) {
    const input = {
      op,
      revision,
      group: "demo",
      viewer: user.id,
      ...flags,
      ...body,
    };
    const res = phone
      ? await phoneRequest(db, "member", input, user)
      : await handle(db, user, input, "");
    const result = await res.json();
    assert.equal(res.status, status, op + " " + (result.error || res.status));
    if (result.revision) revision = result.revision;
    return result;
  }
  const { data } = await call(owner, "read");
  await call(dev, "join");
  await call(viewer, "join");
  await call(owner, "bind", { person: "p2", account: dev.id });
  const task = data.projects[0].features[0].tasks[1];
  return { call, task, data, db };
}
test("实际台账按天校正、记录确认零值，手机同权，改派删除不丢失，普通成员、旧客户端和畸形操作不可覆盖", async (t) => {
  const { call, data, task, db } = await setup(t);
  await call(viewer, "logEffort", log, 403, true);
  await call(dev, "logEffort", { ...log, revision: 1 }, 409);
  await call(dev, "logEffort", { ...log, dualDelivery: false }, 409);
  await call(dev, "logEffort", { ...log, viewer: owner.id }, 409);
  for (const extra of [
    { stage: "repair" },
    { stage: "overhead" },
    { day: add(day, 1) },
    { day: "2026-02-30" },
    { days: "2" },
    { days: 0.001 },
    { days: -1 },
    { person: "p0" },
    { by: owner.name },
  ])
    await call(dev, "logEffort", { ...log, ...extra }, 400);
  const first = await call(dev, "logEffort", log, 200, true);
  assert.equal(first.work.ledger[0].days, 0.5);
  assert.equal(first.work.ledger[0].person, task.owner);
  assert.equal((await call(viewer, "read")).work.ledger, undefined);
  const fixed = await call(dev, "logEffort", { ...log, days: 0 });
  assert.equal(fixed.work.ledger.length, 1);
  assert.equal(fixed.work.ledger[0].days, 0);
  assert.equal(fixed.work.events.length, 2);
  assert.equal((await call(owner, "versions")).versions.length, 1);
  task.owner = "p0";
  await call(owner, "save", { data });
  await call(dev, "logEffort", log, 403);
  const res = await call(owner, "logEffort", log);
  assert.equal(res.work.ledger.length, 2);
  data.projects[0].features[0].tasks.splice(1, 1);
  await call(owner, "save", { data });
  const detached = await call(owner, "bind", { account: "", person: "p2" });
  assert.equal(detached.work.ledger.length, 2);
  assert.equal((await call(dev, "read")).work.ledger, undefined);
  const restored = await call(owner, "save", { data, restorePlan: true });
  assert.equal(restored.work.ledger, undefined);
  const archived = await db.all(
    "SELECT payload FROM work_events WHERE team='demo' ORDER BY seq",
  );
  assert.equal(archived.length, 3);
  assert.ok(archived.every((row) => JSON.parse(row.payload).archived === true));
  assert.equal((await call(owner, "read")).work.ledger, undefined);
});
test("公共投入和未分配项单独登记，未排期任务不可假装已准出", async (t) => {
  const { call, data, task } = await setup(t);
  task.owner = "";
  data.projects[0].overheads = [
    {
      id: "cost",
      name: "看护",
      owner: "p2",
      scope: "project",
      mode: "rate",
      rate: 0.1,
    },
  ];
  await call(owner, "save", { data });
  await call(dev, "logEffort", log, 403);
  await call(owner, "logEffort", log);
  await call(dev, "logEffort", { ...log, task: "cost" }, 400);
  const v = await call(dev, "logEffort", {
    ...log,
    stage: "overhead",
    task: "cost",
  });
  assert.equal(v.work.ledger.length, 1);
  assert.equal(v.work.ledger[0].title, "看护");
  await call(owner, "transition", change, 400);
});
test("准出、修复、回归、验收、重开形成可追溯过程，修复不跳过回归，只有编辑者确认最终交付", async (t) => {
  const { call, data, task } = await setup(t);
  task.delivery = {
    testDays: 5,
    unit: "work",
    strategy: "parallel",
    repair: 0.5,
  };
  task.start = add(day, -5);
  await call(owner, "save", { data });
  await call(dev, "progress", { task: task.id, status: "review" }, 400);
  await call(viewer, "transition", change, 403);
  await call(dev, "transition", { ...change, revision: 1 }, 409);
  await call(dev, "transition", { ...change, dualDelivery: false }, 409);
  for (const extra of [
    { step: "repair" },
    { step: "accept" },
    { step: "regress" },
    { step: "fail" },
    { day: add(day, 1) },
    { day: 2 },
    { actual: day },
  ])
    await call(dev, "transition", { ...change, ...extra }, 400);
  const release = await call(dev, "transition", change, 200, true);
  const active = release.data.projects[0].features[0].tasks[1];
  assert.equal(active.delivery.actual, day);
  assert.equal(executionLabel(active), "验收中");
  await call(dev, "transition", change, 400);
  await call(dev, "transition", { ...change, step: "repair" });
  await call(dev, "progress", { task: task.id, status: "review" }, 400);
  await call(owner, "transition", { ...change, step: "deliver" }, 400);
  await call(dev, "logEffort", { ...log, stage: "repair" });
  await call(dev, "transition", { ...change, step: "regress" });
  await call(dev, "transition", { ...change, step: "deliver" }, 403);
  await call(dev, "progress", { task: task.id, status: "review" });
  await call(owner, "accept", { task: task.id, actual: add(day, -1) }, 400);
  const accepted = await call(owner, "accept", { task: task.id, actual: day });
  assert.equal(accepted.work.progress.length, 0);
  assert.equal(accepted.work.ledger.length, 1);
  assert.equal(accepted.data.projects[0].features[0].tasks[1].actual, day);
  await call(dev, "transition", { ...change, step: "reopen" }, 403);
  const reopened = await call(owner, "transition", {
    ...change,
    step: "reopen",
  });
  const reopenedTask = reopened.data.projects[0].features[0].tasks[1];
  assert.equal(executionLabel(reopenedTask), "修复中");
  assert.ok(reopened.work.events.some((e) => e.action === "完整交付"));
  assert.equal((await call(viewer, "read")).work.events, undefined);
});

test("释放只在明确选择、授权且未锁定冻结时生效，开发和修复预留互不影响，重开恢复修复", async (t) => {
  const { call, data, task } = await setup(t);
  task.delivery = {
    testDays: 3,
    unit: "work",
    strategy: "parallel",
    repair: 1,
  };
  task.start = add(day, 1);
  task.days = 3;
  const release = { ...change, releaseUnused: true };
  await call(owner, "save", { data });
  await call(dev, "transition", release, 403);
  await call(owner, "transition", { ...release, releaseUnused: 1 }, 400);
  task.locked = true;
  await call(owner, "save", { data });
  await call(owner, "transition", release, 400);
  task.locked = false;
  data.projects[0].freezeUntil = add(day, 10);
  await call(owner, "save", { data });
  await call(owner, "transition", release, 400);
  delete data.projects[0].freezeUntil;
  await call(owner, "save", { data });
  const result = await call(owner, "transition", release);
  const get = (r) => r.data.projects[0].features[0].tasks[1].delivery;
  assert.equal(get(result).freeDevelopment, day);
  assert.equal(get(result).freeRepair, undefined);
  const rolling = await call(owner, "transition", {
    ...change,
    step: "withdraw",
  });
  assert.equal(get(rolling).freeDevelopment, undefined);
  await call(owner, "transition", release);
  const done = await call(owner, "transition", { ...release, step: "deliver" });
  assert.equal(get(done).freeRepair, day);
  const reopened = await call(owner, "transition", {
    ...change,
    step: "reopen",
  });
  assert.equal(get(reopened).freeRepair, undefined);
  assert.equal(get(reopened).freeDevelopment, day);
});

test("跨日释放开发或修复预留须重新核对，补录实际日期不改变释放基准", async (t) => {
  const { call, data, task } = await setup(t);
  const yesterday = add(day, -1);
  task.delivery = { testDays: 1, unit: "work", strategy: "after", repair: 2 };
  task.start = yesterday;
  task.days = 5;
  task.rate = 1;
  for (let i = 0; i < 8; i++) data.calendar[add(yesterday, i)] = true;
  await call(owner, "save", { data });
  for (const step of ["release", "deliver"]) {
    const before = await call(owner, "read");
    const input = {
      task: task.id,
      day: yesterday,
      step,
      releaseUnused: true,
      releasePreviewDay: day,
    };
    await call(dev, "transition", input, 403);
    await call(
      owner,
      "transition",
      { ...input, revision: before.revision - 1 },
      409,
    );
    for (const releasePreviewDay of [null, 0, "2026-02-30", ""]) {
      await call(owner, "transition", { ...input, releasePreviewDay }, 400);
    }
    await call(
      owner,
      "transition",
      { ...input, releaseUnused: undefined },
      400,
    );
    const legacy = await call(
      owner,
      "transition",
      { ...input, releasePreviewDay: undefined },
      409,
    );
    assert.match(legacy.error, /刷新/);
    for (const releasePreviewDay of [yesterday, add(day, 1)]) {
      const stale = await call(
        owner,
        "transition",
        { ...input, releasePreviewDay },
        409,
      );
      assert.match(stale.error, /重新核对/);
    }
    const after = await call(owner, "read");
    assert.equal(after.revision, before.revision);
    assert.deepEqual(after.data, before.data);
    assert.deepEqual(after.work, before.work);
    const result = await call(owner, "transition", input);
    const updated = result.data.projects[0].features[0].tasks[1];
    assert.equal(updated.delivery.actual, yesterday);
    assert.equal(updated.delivery.freeDevelopment, day);
    if (step === "deliver") {
      assert.equal(updated.actual, yesterday);
      assert.equal(updated.delivery.freeRepair, day);
    }
  }
});

test("我的任务分别提示准出与交付风险，释放的未来预留不再列为当日投入", async (t) => {
  const { personalWork, tasksOn } = await import("../src/domain/myTasks.ts");
  const { analyze } = await import("../src/domain/plan.ts");
  const { data, task } = await setup(t);
  data.calendar = {};
  task.delivery = {
    testDays: 12,
    unit: "work",
    strategy: "parallel",
    repair: 1,
  };
  task.start = add(day, 1);
  task.days = 2;
  data.projects[0].review = { original: 1, baseline: 1 };
  const baselines = {
    alpha: {
      original: {
        revision: 1,
        calendar: {},
        nodes: {
          at1: {
            due: "",
            release: add(day, -1),
            source: task.id,
            relation: "same",
          },
        },
      },
    },
  };
  const mine = () =>
    personalWork(data, analyze(data), task.owner, [], day, baselines);
  const row = mine().即将到期.find((r) => r.item.task.id === task.id);
  assert.ok(row?.risks.includes("准出晚于基线"));
  assert.equal(tasksOn([row], row.item.release, data.calendar)[0].load, 1);
  task.delivery.actual = day;
  task.delivery.freeDevelopment = day;
  assert.equal(tasksOn([row], row.item.release, data.calendar).length, 0);
  assert.equal(
    mine().即将到期.some((r) => r.item.task.id === task.id),
    false,
  );
});
test("修复、回归、交付不能倒签，重绑成员不能改写原账号不可见的投入", async (t) => {
  const { call, data, task } = await setup(t);
  task.delivery = {
    testDays: 5,
    unit: "work",
    strategy: "parallel",
    repair: 1,
  };
  task.start = add(day, -10);
  await call(owner, "save", { data });
  await call(dev, "logEffort", log);
  await call(dev, "transition", { ...change, day: add(day, -3) });
  await call(dev, "transition", {
    ...change,
    day: add(day, -1),
    step: "repair",
  });
  await call(
    dev,
    "transition",
    { ...change, day: add(day, -2), step: "regress" },
    400,
  );
  await call(dev, "transition", { ...change, step: "regress" });
  await call(
    owner,
    "transition",
    { ...change, day: add(day, -1), step: "deliver" },
    400,
  );
  await call(owner, "bind", { person: task.owner, account: "" });
  await call(owner, "bind", { person: task.owner, account: viewer.id });
  assert.equal((await call(viewer, "read")).work.ledger, undefined);
  await call(viewer, "logEffort", { ...log, days: 1 }, 403);
  assert.equal((await call(owner, "read")).work.ledger[0].days, 0.5);
});

test("有台账的执行项加子项、撤销、合并，历史和当前反馈仅跟随同项目的唯一继承项", async (t) => {
  const { splitNode } = await import("../src/domain/tree.ts");
  const { makeLeaf } = await import("../src/domain/treeActions.ts");
  const { call, data, task } = await setup(t);
  task.delivery = {
    testDays: 2,
    unit: "work",
    strategy: "parallel",
    repair: 1,
  };
  await call(owner, "save", { data });
  await call(dev, "logEffort", log);
  await call(dev, "transition", change);
  const source = await call(dev, "progress", {
    task: task.id,
    status: "active",
    note: "回归测试",
  });
  const next = structuredClone(source.data);
  const inherited = splitNode(next.projects[0], task.id, "sub");
  inherited.tasks[0].name = "继承原排期";
  const assertTask = (result, id) => {
    assert.deepEqual(
      result.work.ledger.map((l) => [l.task, l.days, l.person]),
      [[id, 0.5, task.owner]],
    );
    assert.ok(result.work.events.every((e) => e.task === id));
    assert.equal(result.work.progress[0].task, id);
  };
  assertTask(await call(owner, "save", { data: next }), "sub");
  assertTask(await call(owner, "save", { data: source.data }), task.id);
  assertTask(await call(owner, "save", { data: next }), "sub");
  makeLeaf(next.projects[0], task.id, 1);
  assertTask(await call(owner, "save", { data: next }), task.id);
});
test("双阶段旧计划仅交付字段换序时，唯一子项原样接续台账，逐日投入仍须一致", async (t) => {
  const { splitNode } = await import("../src/domain/tree.ts");
  const { call, data, task, db } = await setup(t);
  task.delivery = {
    repair: 0.2,
    testDays: 2,
    unit: "work",
    strategy: "custom",
    profile: [0.12, 0.08],
  };
  await call(owner, "save", { data });
  await call(dev, "logEffort", log);
  const stored = await call(owner, "read");
  const old = stored.data.projects[0].features[0].tasks[1];
  old.delivery = Object.fromEntries(Object.entries(old.delivery).reverse());
  await db.write(
    "UPDATE teams SET data=?,work_delta='{}',revision=revision+1 WHERE id='demo'",
    JSON.stringify(stored.data),
  );
  const source = await call(owner, "read");
  const next = structuredClone(source.data);
  const child = splitNode(next.projects[0], task.id, "sub").tasks[0];
  await call(viewer, "save", { data: next }, 403);
  await call(owner, "save", { data: next, revision: source.revision - 1 }, 409);
  for (const change of [
    { profile: [0.08, 0.12] },
    { testDays: 3 },
    { profile: [0.1, 0.12] },
  ]) {
    child.delivery = { ...old.delivery, ...change };
    await call(owner, "save", { data: next }, 400);
  }
  const pending = await call(owner, "read");
  assert.equal(pending.revision, source.revision);
  assert.deepEqual(pending.work, source.work);
  child.delivery = old.delivery;
  const split = await call(owner, "save", { data: next });
  assert.equal(split.revision, source.revision + 1);
  assert.deepEqual(split.work.ledger, [
    { ...source.work.ledger[0], task: "sub" },
  ]);
  const restored = await call(owner, "save", { data: source.data });
  assert.deepEqual(restored.work.ledger, source.work.ledger);
});
test("有台账的工作不能移交给其他人、其他项目或多个可能的继承项", async (t) => {
  const { splitNode } = await import("../src/domain/tree.ts");
  const { call, data, task } = await setup(t);
  const saved = await call(dev, "logEffort", log);
  for (const mode of ["owner", "days", "multi", "project", "reuse"]) {
    const next = structuredClone(data);
    const branch = splitNode(next.projects[0], task.id, "sub");
    if (mode === "owner") branch.tasks[0].owner = "p0";
    if (mode === "days") branch.tasks[0].days++;
    if (mode === "multi")
      branch.tasks.push({ ...branch.tasks[0], id: "other" });
    if (mode === "project")
      next.projects[1].features[0].tasks.push(branch.tasks.pop());
    if (mode === "reuse")
      branch.tasks = [next.projects[0].features[0].tasks.shift()];
    await call(owner, "save", { data: next }, 400);
    assert.deepEqual((await call(dev, "read")).work, saved.work);
  }
});
test("常规保存、批处理和预览不能绕过修复回归或倒签交付，合法交付和计划撤销保留台账", async (t) => {
  const { call, data, task } = await setup(t);
  task.delivery = {
    testDays: 2,
    unit: "work",
    strategy: "parallel",
    repair: 1,
  };
  await call(owner, "save", { data });
  await call(dev, "transition", { ...change, day: add(day, -5) });
  const fixing = await call(dev, "transition", {
    ...change,
    step: "repair",
    day: add(day, -4),
  });
  const invalid = structuredClone(fixing.data);
  const input = invalid.projects[0].features[0].tasks[1];
  input.actual = day;
  delete input.delivery.repairing;
  await call(owner, "save", { data: invalid }, 400);
  const ready = await call(dev, "transition", {
    ...change,
    step: "regress",
    day,
  });
  const path = [
    "projects",
    "alpha",
    "features",
    "a",
    "tasks",
    task.id,
    "actual",
  ];
  input.actual = add(day, -3);
  await call(owner, "save", { data: invalid }, 400);
  await call(
    owner,
    "preview",
    { ops: [{ op: "set", path, value: input.actual }] },
    400,
  );
  await call(
    owner,
    "batch",
    { ops: [{ op: "set", path, value: input.actual }] },
    400,
  );
  assert.equal((await call(owner, "read")).revision, ready.revision);
  input.actual = day;
  const accepted = await call(owner, "save", { data: invalid });
  assert.equal(accepted.work.events.at(-1).action, "完整交付");
  const undone = await call(owner, "save", { data: ready.data });
  assert.equal(undone.work.events.at(-1).action, "撤回交付");
});

test("拆表后读取不能拼接旧授权和更新后的台账", async (t) => {
  const { db, call } = await setup(t);
  await call(dev, "logEffort", log);
  const original = db.one;
  let interleaved = false;
  db.one = async (sql, ...args) => {
    const row = await original(sql, ...args);
    if (!interleaved && sql.includes("AS generation FROM teams WHERE id=")) {
      interleaved = true;
      const members = JSON.parse(row.members).filter((m) => m.id !== dev.id);
      await db.write(
        "UPDATE teams SET members=?,revision=revision+1 WHERE id='demo'",
        JSON.stringify(members),
      );
    }
    return row;
  };
  const stale = await call(dev, "read", {}, 409);
  assert.equal(interleaved, true);
  assert.equal(stale.work, undefined);
  await call(dev, "read", {}, 403);
});

test("长账按本人权限翻页，汇总保留旧流转日期和全量投入，旧客户端仍可看全部", async (t) => {
  const { call, data, task } = await setup(t);
  task.delivery = {
    repair: 1,
    testDays: 2,
    unit: "work",
    strategy: "parallel",
  };
  task.start = add(day, -3);
  await call(owner, "save", { data });
  await call(dev, "transition", change);
  for (let n = 0; n < 43; n++)
    await call(dev, "logEffort", { ...log, days: n / 100 });
  const full = await call(dev, "read");
  const summary = await call(dev, "read", { workSummary: true });
  assert.equal(full.work.events.length, 44);
  assert.equal(summary.work.historyCounts["alpha/at1"], 44);
  assert.deepEqual(summary.work.ledger, full.work.ledger);
  assert.equal(summary.work.events.length, 21);
  assert.equal(summary.work.events[0].action, "开发准出");
  const page = { project: "alpha", task: "at1", offset: 20 };
  const older = await call(dev, "workHistory", page, 200, true);
  assert.deepEqual(older.events, full.work.events.slice(4, 24).reverse());
  assert.deepEqual(
    (await call(owner, "workHistory", { ...page, offset: 40 })).events,
    full.work.events.slice(0, 4).reverse(),
  );
  assert.deepEqual(
    (await call(dev, "workHistory", { ...page, offset: 60 })).events,
    [],
  );
  await call(dev, "workHistory", { ...page, revision: 1 }, 409);
  await call(dev, "workHistory", { ...page, viewer: owner.id }, 409);
  for (const offset of [-1, 0.5, "20", null])
    await call(dev, "workHistory", { ...page, offset }, 400);
  await call(viewer, "workHistory", page, 403, true);
  await call(owner, "bind", { account: "", person: task.owner });
  await call(dev, "workHistory", page, 403);
  await call(owner, "bind", { account: viewer.id, person: task.owner });
  assert.deepEqual(
    (await call(viewer, "workHistory", { ...page, offset: 0 })).events,
    [],
  );
  await call(owner, "save", { data, restorePlan: true });
  assert.deepEqual(
    (await call(owner, "workHistory", { ...page, offset: 0 })).events,
    [],
  );
});

test("站点重置使同组同版本的在途历史读取失效", async (t) => {
  const { db, call } = await setup(t);
  await call(dev, "logEffort", log);
  const original = db.all;
  let interrupted = false;
  db.all = async (sql, ...args) => {
    if (!interrupted && sql.includes("work_events")) {
      interrupted = true;
      await db.write(
        "INSERT INTO security VALUES ('site-generation','next',0)",
      );
    }
    return original(sql, ...args);
  };
  const stale = await call(
    dev,
    "workHistory",
    { project: "alpha", task: "at1", offset: 0 },
    409,
  );
  assert.equal(interrupted, true);
  assert.equal(stale.events, undefined);
});
