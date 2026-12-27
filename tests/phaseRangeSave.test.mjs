import assert from "node:assert/strict";
import test from "node:test";
import { connect } from "../portable/sqlite.mjs";
import { handle } from "../src/server/service.ts";

const manager = { id: "manager", name: "甲", manager: true, projects: [] };
const reader = { id: "reader", name: "乙", manager: false, projects: [] };

async function setup(t, advance = 1) {
  const db = connect();
  t.after(() => db.close());
  // 设计阶段为周一至周五，后移 3 个工作日、提前 1 个工作日恰好都落在周四。
  const task = {
    id: "review",
    name: "评审",
    owner: "",
    start: "",
    rate: 1,
    days: 1,
    predecessors: [{ id: "design", type: "SS", lag: 3 }],
    phaseDeadline: { id: "design", advance },
  };
  const feature = { id: "module", name: "模块", color: 0, tasks: [task] };
  const project = {
    id: "project",
    name: "研发",
    from: "2021-01-04",
    to: "2021-01-29",
    marks: [],
    phases: [
      { id: "design", name: "设计", date: "2021-01-04", color: 0 },
      { id: "build", name: "开发", date: "2021-01-09", color: 1 },
    ],
    features: [feature],
  };
  const data = { people: [], calendar: {}, projects: [project] };
  // 直接装入旧版可保存的记录，避免依赖新版写入校验来构造历史数据。
  await db.write(
    "INSERT INTO teams (id,name,revision,data,members,history) VALUES ('team','测试组',7,?,?,'[]')",
    JSON.stringify(data),
    JSON.stringify([manager, reader]),
  );
  async function save(user = manager, revision = 7) {
    const response = await handle(db, user, {
      op: "save",
      group: "team",
      planning: true,
      resources: true,
      dependencyTree: true,
      phaseDependencies: true,
      phaseDeadlines: true,
      revision,
      data,
    });
    return { status: response.status, ...(await response.json()) };
  }
  const stored = () => db.one("SELECT revision,data FROM teams WHERE id='team'");
  async function rejectRange() {
    const before = await stored();
    const result = await save();
    assert.equal(result.status, 400);
    assert.match(result.error, /最早开工.*最晚交付/);
    assert.deepEqual(await stored(), before);
  }
  return { data, project, feature, task, save, rejectRange };
}

test("未排期项收紧阶段截止后无可选日期，普通保存拒绝且不推进版本", async (t) => {
  const { task, rejectRange } = await setup(t);
  task.phaseDeadline.advance = 2;
  await rejectRange();
});

test("仅缩短阶段使既有范围失效时拒绝保存", async (t) => {
  const { project, rejectRange } = await setup(t);
  project.phases[1].date = "2021-01-08";
  await rejectRange();
});

test("仅修改工作日历使最早开工晚于阶段截止时拒绝保存", async (t) => {
  const { data, rejectRange } = await setup(t);
  data.calendar["2021-01-05"] = false;
  await rejectRange();
});

test("上级新增的阶段截止与下级开工限制叠加后无可选日期时拒绝保存", async (t) => {
  const { feature, rejectRange } = await setup(t);
  feature.phaseDeadline = { id: "design", advance: 2 };
  await rejectRange();
});

test("历史阶段范围已倒置时仍可改名并保留原约束", async (t) => {
  const { data, task, save } = await setup(t, 2);
  task.name = "联合评审";
  const result = await save();
  assert.equal(result.status, 200, result.error);
  assert.deepEqual(result.data, data);
});

test("阶段范围仅余一天时允许登记实际超期交付，仍校验编辑权和版本", async (t) => {
  const { data, task, save } = await setup(t);
  task.start = "2021-01-07";
  task.actual = "2021-01-08";
  assert.equal((await save(reader)).status, 403);
  assert.equal((await save(manager, 6)).status, 409);
  const result = await save();
  assert.equal(result.status, 200, result.error);
  assert.deepEqual(result.data, data);
});
