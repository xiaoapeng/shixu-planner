import assert from "node:assert/strict";
import test from "node:test";
import { createStudioBoard } from "../src/ui/studio/draft.ts";
import { preservingCandidate, preview } from "../src/ui/studio/assignment.ts";

const start = "2027-01-04";
const second = "2027-01-05";
const skills = (level, extra) => [
  { name: "接口", level: 2 },
  { name: extra, level: 3 },
  { name: " Go ", level },
];
const member = (id, overrides) => ({
  id,
  name: id,
  color: 0,
  role: "研发",
  rate: 1,
  windows: [],
  skills: skills(3, "无关技能" + id),
  ...overrides,
});

function mixedSelection(tasks, people, extra = [], options = {}) {
  const p = {
    id: "p",
    name: "排期",
    from: start,
    to: "2027-01-31",
    features: [],
    marks: [],
    phases: [],
    rootTasks: tasks,
    ...options,
  };
  const q = { ...p, id: "q", name: "其他项目", phases: [], rootTasks: extra };
  const data = { calendar: {}, projects: [p, q], people };
  const ctx = createStudioBoard(data, p, start)(p);
  return {
    ctx,
    ids: tasks.filter((t) => t.start).map((t) => t.id),
    start,
    firstDay: start,
  };
}

test("选区同日超量时，不为每位原负责人试排整份计划", () => {
  const people = Array.from({ length: 20 }, (_, i) => member("p" + i));
  const tasks = people.map(({ id }, i) => ({
    id: "t" + i,
    name: "任务" + i,
    owner: id,
    start,
    days: 0.1,
    rate: 0.1,
  }));
  const selection = mixedSelection(tasks, people);
  const estimates = new Map();
  assert.deepEqual(
    people.filter(preservingCandidate(selection, estimates)),
    [],
  );
  assert.equal(estimates.size, 0, "每日余量已经不足，无须计算顺延方案");
  const alternative = preview(selection, people[0].id).next().value;
  assert.ok(alternative.refit, "常规选人仍可按余量改派");
});

test("多人原排期恰好能承接，独立任务共用一次保期核对", () => {
  const people = Array.from({ length: 20 }, (_, i) => member("p" + i));
  const tasks = people.map(({ id }, i) => ({
    id: "t" + i,
    name: "任务" + i,
    owner: id,
    start: i < 10 ? start : second,
    days: 0.1,
    rate: 0.1,
  }));
  const selection = mixedSelection(tasks, people);
  const estimates = new Map();
  assert.deepEqual(
    people.filter(preservingCandidate(selection, estimates)),
    people,
  );
  assert.equal(estimates.size, 1);
});

test("原负责人只需承接新增投入，但保期仍逐项核对技能和前置约束", () => {
  const a = {
    id: "a",
    name: "开发",
    start,
    days: 0.6,
    rate: 1,
    owner: "old",
    skills: [{ name: "Go", level: 3 }],
  };
  const b = {
    id: "b",
    name: "测试",
    start,
    days: 0.4,
    rate: 1,
    owner: "other",
  };
  const third = { ...b, id: "extra", owner: "old", days: 0.01 };
  const people = [member("old"), member("other"), member("new")];
  const check = (selection, expected) => {
    const matches = people.filter(({ id }) => {
      const row = preview(selection, id).next().value;
      return !row.blocked && !row.refit;
    });
    assert.deepEqual(
      matches.map((p) => p.id),
      expected,
    );
    for (const order of [people, [...people].reverse()]) {
      const actual = order.filter(preservingCandidate(selection, new Map()));
      assert.deepEqual(
        actual,
        order.filter((p) => matches.includes(p)),
      );
    }
  };
  check(mixedSelection([a, b], people), ["old", "other", "new"]);
  check(mixedSelection([a, b], people, [third]), ["other", "new"]);
  check(mixedSelection([a, b], people, [], { freezeUntil: start }), []);
  const pending = { ...b, id: "pending", owner: "", start: "" };
  const constrained = { ...a, predecessors: [{ id: pending.id, lag: 0 }] };
  // The old owner's first day is overbooked. It requires no new work,
  // and only the second day must pass the scheduler's dependency checks.
  const items = [constrained, { ...b, start: second }, pending];
  check(mixedSelection(items, people, [{ ...third, days: 0.41 }]), ["old"]);
  const phases = [
    { id: "dev", name: "开发", date: start, color: 0 },
    { id: "test", name: "验收", date: second, color: 1 },
  ];
  const late = {
    ...b,
    start: second,
    phaseDeadline: { id: "dev", advance: 0 },
  };
  check(mixedSelection([a, late], people, [], { phases }), ["other"]);
  check(
    mixedSelection([{ ...a, skills: [{ name: "Go", level: 4 }] }, b], people),
    [],
  );
});

test("保期按选区的最高技能门槛核对，额外技能不重复触发全计划试排", () => {
  const item = {
    id: "a",
    name: "开发",
    days: 0.5,
    rate: 1,
    start,
    owner: "old",
    role: "研发",
    skills: [{ name: "Go", level: 3 }],
  };
  const project = {
    id: "p",
    name: "计划",
    from: start,
    to: "2027-01-31",
    marks: [],
    phases: [],
    features: [],
    rootTasks: [
      item,
      {
        ...item,
        id: "b",
        name: "联调",
        days: 0.4,
        start: second,
        skills: [
          { name: "go", level: 2 },
          { name: "接口", level: 2 },
        ],
      },
    ],
  };
  const people = [
    member("old"),
    member("low", { skills: skills(2, "测试") }),
    member("missing", { skills: [{ name: "go", level: 3 }] }),
    member("fits", { windows: [{ from: second, to: second, rate: 0.4 }] }),
    member("busy"),
    member("limited", { windows: [{ from: second, to: second, rate: 0.39 }] }),
    member("otherRole", { role: "测试", skills: skills(4, "产品") }),
    ...Array.from({ length: 12 }, (_, i) => member("dev" + i)),
  ];
  const other = {
    ...project,
    id: "q",
    name: "其他项目",
    rootTasks: ["fits", "busy"].map((owner, i) => ({
      ...item,
      id: "d" + i,
      owner,
      days: i ? 0.51 : 0.5,
    })),
  };
  const data = { calendar: {}, projects: [project, other], people };
  const ctx = createStudioBoard(data, project, start)(project);
  const selection = { ctx, ids: ["a", "b"], start, firstDay: start };
  const actual = new Map(
    people.map(({ id }) => [id, preview(selection, id).next().value]),
  );
  const expected = people.filter(({ id }) => {
    const result = actual.get(id);
    return id !== "old" && !result.blocked && !result.refit;
  });
  assert.deepEqual(expected, [people[3], ...people.slice(6)]);
  for (const warm of [true, false]) {
    // The first five visible candidates may have already finished estimating.
    const estimates = new Map(warm ? [...actual].slice(0, 5) : []);
    const matches = people.filter(preservingCandidate(selection, estimates));
    assert.deepEqual(matches, expected);
    assert.equal(
      estimates.size,
      warm ? 5 : 1,
      "不能为每种无关技能重新生成完整预估",
    );
  }
});
