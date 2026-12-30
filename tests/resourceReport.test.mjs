import { test } from "node:test";
import assert from "node:assert/strict";
import { gapReport } from "../src/domain/gapReport.ts";
import {
  gapRoles,
  roleAvailability,
  gapCards,
} from "../src/domain/gapCards.ts";
import { analyze } from "../src/domain/plan.ts";
import { resourceReport, monthlySeries } from "../src/domain/resourceReport.ts";

const person = {
  id: "p",
  name: "林",
  role: "前端",
  color: 1,
  rate: 1,
  windows: [],
};
const from = "2026-12-31";
const to = "2027-01-04";
const task = (id, owner, start, days = 1) => ({
  id,
  name: id,
  days,
  owner,
  start,
  rate: 1,
});
const project = {
  id: "one",
  name: "甲",
  features: [],
  phases: [],
  marks: [],
  from,
  to,
};
function report(
  rootTasks,
  { overheads, people = [person], other = [], calendar = {} } = {},
) {
  const p = { ...project, rootTasks, overheads };
  const data = {
    projects: [p, { ...project, id: "two", rootTasks: other }],
    people,
    calendar,
  };
  const m = analyze(data);
  const resource = resourceReport(
    [...m.items.values()].filter((i) => i.project === p),
    p,
    m,
    calendar,
  );
  const lines = gapReport({ data }, m).projects[0].phases.flatMap(
    (phase) => phase.lines,
  );
  return { ...resource, roles: gapRoles(lines, m), m, calendar };
}

test("人员、时间四种状态独立，特殊项不产生人日且不混入未落实", () => {
  const r = report([
    task("both", "p", from),
    task("owner", "p", "", 0.01),
    task("date", "", from, 0.33),
    task("none", "", "", 2),
    ...["wait", "event", "unknown"].map((mode) => ({
      ...task(mode, "", "", 0),
      mode,
    })),
  ]);
  assert.deepEqual(r.effort.total, { days: 3.34, months: 0.154 });
  assert.equal(r.effort.pending.days, 2.34);
  assert.deepEqual(
    r.states.map((s) => [s.items.length, s.days]),
    [
      [1, 1],
      [1, 0.01],
      [1, 0.33],
      [1, 2],
    ],
  );
  assert.equal(r.special.length, 3);
  assert.equal(r.byState.unassignedScheduled.days, 0.33);
  assert.equal(r.byState.unassignedUnscheduled.days, 2);
  assert.equal(r.unscheduledDays, 2.01);
  assert.equal(r.months[0].days, 1.33);
  assert.equal(r.months[0].unassigned, 0.33);
});

test("岗位缺口逐日核对，别的项目占用、部分请假、补班和空闲日不能抹平缺口", () => {
  const r = report(
    [
      { ...task("date", "", from, 1.25), role: "前端" },
      { ...task("none", "", "", 0.5), role: "前端" },
      task("no-role", "", from, 0.4),
    ],
    {
      other: [task("busy", "p", from, 0.75)],
      people: [
        {
          ...person,
          windows: [{ from: "2027-01-02", to: "2027-01-02", rate: 0.1 }],
        },
      ],
      calendar: { "2027-01-01": false, "2027-01-02": true },
    },
  );
  const front = r.roles.find((row) => row.role === "前端");
  assert.equal(front.total.unassigned, 1.25);
  assert.equal(front.total.undated, 0.5);
  assert.equal(
    roleAvailability(front.people, r.m, r.calendar, r.from, r.to),
    1.35,
  );
  assert.equal(front.total.shortage, 0.9);
  assert.deepEqual(
    gapCards(front.lines).flatMap((c) =>
      c.dates.map((d) => [d.day, d.total.shortage]),
    ),
    [
      [from, 0.75],
      ["2027-01-02", 0.15],
    ],
  );
  assert.equal(r.roles.find((row) => !row.role).total.unknownRole, 0.4);
  assert.deepEqual(
    r.months.map((m) => [m.key, m.workdays, m.days]),
    [
      ["2026-12", 23, 1.4],
      ["2027-01", 21, 0.25],
    ],
  );
});

test("月度波形区分状态同名成员与待分配需求，跨项目占用仍按编号汇总", () => {
  for (const name of [
    "待分配",
    "未分配",
    "未指派",
    "无负责人",
    "原成员",
    "已移除成员",
    "待分配 · 前端",
  ]) {
    const r = report([task("a", "p", from, 0.4), task("b", "", from, 0.4)], {
      people: [{ ...person, name }],
      other: [task("ext", "p", from, 0.6)],
    });
    const rows = monthlySeries(r.months, "member");
    assert.deepEqual(
      rows.find((s) => s.id === "p"),
      {
        id: "p",
        label: name + " · 编号 p",
        days: 0.4,
      },
    );
    assert.deepEqual(
      rows.find((s) => !s.id),
      {
        id: "",
        label: "待分配",
        days: 0.4,
      },
    );
    assert.equal(r.months[0].unassigned, 0.4);
    assert.equal(r.m.conflicts.length, 0);
    assert.equal(r.m.people.get("p").name, name);
  }
});

test("公共与特性叠加，月份按实际投入分摊，分组保留同名成员", () => {
  const r = report([task("a", "p", from, 0.02), task("b", "p2", from, 0.03)], {
    people: [person, { ...person, id: "p2" }],
    overheads: [
      {
        id: "o",
        name: "例会",
        owner: "p",
        mode: "rate",
        scope: "project",
        rate: 0.1,
      },
    ],
  });
  assert.equal(r.effort.total.days, 0.35);
  assert.deepEqual(
    r.months.map((m) => m.days),
    [0.15, 0.2],
  );
  assert.deepEqual(
    monthlySeries(r.months, "member")
      .map((s) => s.days)
      .sort(),
    [0.03, 0.32],
  );
  assert.deepEqual(
    monthlySeries(r.months, "role").map((s) => s.days),
    [0.35],
  );
  assert.deepEqual(
    monthlySeries(r.months, "type")
      .map((s) => s.days)
      .sort(),
    [0.05, 0.3],
  );
  assert.equal(r.owners[0].peak, 0.12);
});

test("项目外日期仍计入拟投入，空月份不跨过，整月休息不除零", () => {
  const r = report([task("outside", "", "2027-03-01", 0.01)], {
    calendar: Object.fromEntries(
      Array.from({ length: 28 }, (_, i) => [
        "2027-02-" + String(i + 1).padStart(2, "0"),
        false,
      ]),
    ),
  });
  assert.deepEqual(
    r.months.map((m) => m.days),
    [0, 0, 0, 0.01],
  );
  assert.equal(r.months[2].workdays, 0);
});

test("角色按人选推荐的口径忽略大小写及两端空格，同岗余量只抵扣一次", () => {
  const r = report(
    [
      { ...task("qa-one", "", from, 0.75), role: " qa " },
      { ...task("qa-two", "", from, 0.5), role: "Qa" },
    ],
    { people: [{ ...person, role: "QA" }] },
  );
  assert.equal(r.roles.length, 1);
  assert.equal(r.roles[0].people.length, 1);
  assert.equal(r.roles[0].total.shortage, 0.25);
  assert.equal(r.roles[0].total.unassigned, 1.25);
  assert.equal(monthlySeries(r.months, "role").length, 1);
});

test("月度波形按全组重名区分成员，不改变人员姓名或合并工作量", () => {
  const people = [person, { ...person, id: "q" }];
  const r = report([task("first", "p", from), task("second", "q", from)], {
    people,
  });
  const month = r.months[0].member;
  assert.equal(month.get("p").label, "林 · 编号 p");
  assert.equal(month.get("q").label, "林 · 编号 q");
  assert.equal(month.get("q").days, 1);
  assert.equal(r.m.people.get("q").name, "林");
});
