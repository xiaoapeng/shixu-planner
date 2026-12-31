import test from "node:test";
import assert from "node:assert/strict";
import { groupSchedule } from "../src/domain/dependencies.ts";
import { analyze } from "../src/domain/plan.ts";
import { studioBlocked } from "../src/domain/studioCapacity.ts";
import { normalizeStudio } from "../src/domain/studioOrder.ts";
import {
  createStudioBoard,
  makeStudio,
  projectSignature,
} from "../src/ui/studio/draft.ts";
import { createPreviewSession } from "../src/ui/studio/previewSession.ts";

const today = "2027-01-01";
const task = (id) => ({
  id,
  name: "开发",
  owner: "dev",
  start: "2027-01-04",
  rate: 1,
  days: 5,
});
const project = (id, ...tasks) => ({
  id,
  name: id,
  from: today,
  to: "2027-01-29",
  rootTasks: tasks,
  features: [],
  phases: [],
  marks: [],
});
const plan = (...projects) => ({
  calendar: {},
  projects,
  people: [{ id: "dev", name: "林晓", rate: 1, windows: [] }],
});

test("看板人力、依赖和可编辑状态只计算一次本项的五天排期", () => {
  const p = project("p", task("a"));
  const data = plan(p);
  let reads = 0;
  // A weekday inside this task, away from any deadline or dependency.
  Object.defineProperty(data.calendar, "2027-01-06", {
    get() {
      reads++;
      return true;
    },
  });
  const board = makeStudio(data, p, today);
  assert.equal(board.risks.get("a").due, "2027-01-08");
  assert.equal(board.blocked.get("a"), "");
  assert.equal(board.dates.get("a").get("2027-01-06"), 1);
  assert.equal(reads, 1);
});

test("同版看板复用同名路径，改期与撤销仍按当前任务和日历计算", () => {
  const p = project("p", task("a"), task("b"));
  const data = plan(p);
  const view = createStudioBoard(data, p, today);
  const before = view(p);
  const next = structuredClone(p);
  next.rootTasks[0].start = "2027-01-11";
  next.rootTasks[0].profile = [0, 0.25];
  const moved = view(next);
  assert.equal(moved.label, before.label);
  assert.equal(moved.dependencyPath, before.dependencyPath);
  assert.notEqual(moved.label("a"), moved.label("b"));
  assert.equal(moved.risks.get("a").first, "2027-01-12");
  assert.equal(moved.dates.get("a").get("2027-01-12"), 0.25);
  assert.deepEqual(view(p).dates, before.dates);
  const revised = structuredClone(data);
  revised.calendar["2027-01-04"] = false;
  const renamed = revised.projects[0];
  renamed.rootTasks[0].name = "验收";
  const restored = createStudioBoard(revised, renamed, today)(renamed);
  assert.equal(restored.label("a"), "验收");
  assert.match(restored.dependencyPath("a"), /验收/);
  assert.equal(restored.risks.get("a").first, "2027-01-05");
});

test("跨项目依赖顺延和优先级与独立计算一致，修改前置后重新计算", () => {
  const p = project("p", task("a"), task("b"), task("c"));
  p.studio = { order: ["c", "a", "b"], batches: [], fixed: [] };
  p.rootTasks[1].predecessors = [{ id: "a", lag: 0 }];
  const other = project("q", task("x"));
  other.rootTasks[0].profile = [0, 0.25];
  p.rootTasks[0].predecessors = [{ id: "x", lag: 1 }];
  const data = plan(p, other);
  const view = createStudioBoard(data, p, today);
  const next = structuredClone(p);
  delete next.rootTasks[0].predecessors;
  for (const current of [p, next, p]) {
    const board = view(current);
    const expected = { ...data, projects: [current, other] };
    assert.deepEqual(board.layout, normalizeStudio(expected, current));
    assert.deepEqual(board.risks, groupSchedule(expected).rows);
    assert.deepEqual(board.model.cells, analyze(expected).cells);
    for (const t of current.rootTasks)
      assert.equal(
        board.blocked.get(t.id),
        studioBlocked(t, current, data.calendar, today),
      );
  }
});

test("长撤销栈只缓存当前比较的两份完整签名，不重复序列化连续修改", () => {
  const p = project("p", task("a"));
  const session = createPreviewSession(plan(p), p, today);
  const reads = Array(31).fill(0);
  // Keep every project alive, just as the editor's undo stack does.
  const history = reads.map((_, i) => ({
    ...p,
    rootTasks: [{ ...task("a"), days: i + 1 }],
    get name() {
      reads[i]++;
      return p.name;
    },
  }));
  for (let i = 1; i < history.length; i++) {
    assert.notEqual(
      session.signature(history[i - 1]),
      session.signature(history[i]),
    );
  }
  assert.deepEqual(reads, Array(31).fill(1));
  const latest = session.signature(history[30]);
  const previous = session.signature(history[29]);
  assert.notEqual(latest, previous);
  assert.equal(reads[30], 1);
  assert.equal(reads[29], 1);
  for (let i = 28; i >= 0; i--) {
    const expected = projectSignature({
      ...p,
      rootTasks: [{ ...task("a"), days: i + 1 }],
    });
    assert.equal(session.signature(history[i]), expected);
    assert.equal(reads[i], 2, "旧签名应已释放，需要时精确重建");
  }
});

test("撤销重做按当前版本复用变更判断，首次布局和抵消步骤仍按完整计划核对", () => {
  const p = project("p", task("a"), task("b"));
  const data = plan(p);
  const session = createPreviewSession(data, p, today);
  let reads = 0;
  const history = Array.from({ length: 31 }, (_, i) => ({
    ...p,
    studio: normalizeStudio(data, p),
    rootTasks: [{ ...task("a"), days: 5 + (i % 3) }, task("b")],
    get name() {
      reads++;
      return p.name;
    },
  }));
  const verify = (step) =>
    assert.equal(session.changed(step), step.rootTasks[0].days !== 5);
  history.forEach(verify);
  assert.equal(reads, history.length);
  history.slice().reverse().forEach(verify);
  history.forEach(verify);
  assert.equal(reads, history.length, "撤销和重做无需重新序列化项目");
  const updated = createPreviewSession(plan(history[1]), history[1], today);
  assert.equal(updated.changed(history[0]), true);
  assert.equal(updated.changed(history[1]), false);
});

test("落位复用当前试排，另一天、另一批和另一版都不能命中", () => {
  const p = project("p", task("a"), task("b"));
  const data = plan(p);
  const session = createPreviewSession(data, p, today);
  const before = session.board(p);
  const move = { kind: "move", ids: ["a"], start: "2027-01-11" };
  const preview = session.preview(before, move);
  assert.equal(
    session.resolve(before, { ...move, ids: ["a"] }),
    preview.project,
  );
  assert.equal(session.board(preview.project), preview);
  assert.equal(session.board(p), before);
  assert.equal(
    session.resolve(before, { ...move, start: "2027-01-13" }).rootTasks[0]
      .start,
    "2027-01-13",
  );
  assert.equal(
    session.resolve(before, { ...move, ids: ["b"] }).rootTasks[0].start,
    "2027-01-04",
  );
  const updated = createPreviewSession(
    { ...data, calendar: { "2027-01-11": false } },
    p,
    today,
  );
  assert.equal(
    updated.preview(updated.board(p), move).task("a").start,
    "2027-01-12",
  );
  assert.equal(p.rootTasks[0].start, "2027-01-04");
});

test("同一计划换用新日历时，不沿用旧日历上的依赖时间", () => {
  const p = project("p", task("a"), task("b"));
  p.rootTasks[1].predecessors = [{ id: "a", lag: 0 }];
  const data = plan(p);
  const adjusted = { ...data, calendar: { "2027-01-04": false } };
  assert.deepEqual(
    groupSchedule(adjusted, analyze(data)).rows,
    groupSchedule(adjusted).rows,
  );
});

test("复用改期命令对象时，松手仍按最新任务和日期计算", () => {
  const p = project("p", task("a"), task("b"));
  const session = createPreviewSession(plan(p), p, today);
  const before = session.board(p);
  const command = { kind: "move", ids: ["a"], start: "2027-01-11" };
  session.preview(before, command);
  command.start = "2027-01-13";
  assert.equal(
    session.resolve(before, command).rootTasks[0].start,
    command.start,
  );
  session.preview(before, command);
  command.ids[0] = "b";
  assert.equal(
    session.resolve(before, command).rootTasks[1].start,
    command.start,
  );
});
