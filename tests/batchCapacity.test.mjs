import assert from "node:assert/strict";
import test from "node:test";
import { batchCapacity } from "../src/domain/batchCapacity.ts";
import { analyze, schedule } from "../src/domain/plan.ts";

const day = (n) => "2027-01-" + String(n).padStart(2, "0");
const task = (id, fields = {}) => ({
  id,
  name: id,
  owner: "",
  start: "",
  rate: 1,
  days: 1,
  ...fields,
});
const person = (id, fields = {}) => ({
  id,
  name: id,
  rate: 1,
  role: "",
  color: 0,
  windows: [],
  ...fields,
});
function setup(people, ...tasks) {
  const project = {
    id: "a",
    name: "项目甲",
    from: day(4),
    to: day(29),
    rootTasks: tasks,
    features: [],
    phases: [],
    marks: [],
  };
  return {
    calendar: {},
    people,
    projects: [project, { ...project, id: "b", name: "项目乙", rootTasks: [] }],
  };
}
function publish(data, offers) {
  const copy = structuredClone(data);
  for (const [i, offer] of offers.entries()) {
    const t = copy.projects[0].rootTasks[i];
    assert.ok(offer.result, JSON.stringify(offer));
    Object.assign(t, {
      owner: offer.owner,
      profile: offer.profile,
      start: offer.result.start,
    });
    assert.equal(t.start, offer.result.slots[0].day);
    assert.deepEqual(schedule(t, data.calendar), offer.result);
  }
  assert.deepEqual(analyze(copy).conflicts, []);
}
test("批量分配只用所选人员，逐项扣除跨项目、公共投入和本轮已用人力，预览不写原计划", () => {
  const a = task("a", { days: 0.67, rate: 0.4, profile: [0.15] });
  const b = task("b", { days: 0.08 });
  const data = setup(
    [
      person("空闲"),
      person("选中", {
        rate: 0.8,
        windows: [{ from: day(5), to: day(5), rate: 0.55 }],
      }),
    ],
    a,
    b,
  );
  data.projects[1].rootTasks = [
    task("已有", { owner: "选中", start: day(4), days: 0.25 }),
  ];
  data.projects[1].overheads = [
    {
      id: "cost",
      name: "看护",
      owner: "选中",
      scope: "project",
      mode: "rate",
      rate: 0.25,
    },
  ];
  data.calendar[day(6)] = false;
  const original = structuredClone(data);
  const place = batchCapacity(data, ["选中"]);
  const first = place(a, day(4), "", "");
  assert.equal(first.owner, "选中");
  assert.deepEqual(first.result.slots, [
    { day: day(4), load: 0.3 },
    { day: day(5), load: 0.3 },
    { day: day(7), load: 0.07 },
  ]);
  assert.match(first.warnings.join(""), /逐日投入/);
  const second = place(b, day(4), "", "");
  assert.equal(second.result.start, day(7));
  assert.deepEqual(data, original);
  publish(data, [first, second]);
});

test("优先最早完整交付，交期相同按所需角色、技能与候选顺序决胜", () => {
  const t = task("t", { role: "研发", skills: [{ name: "Go", level: 3 }] });
  const p = (id, level, role = "研发", rate = 1) =>
    person(id, { skills: [{ name: " go ", level }], role, rate });
  const data = setup(
    [
      p("a", 5, "后端"),
      p("b", 3),
      p("c", 4),
      p("d", 4),
      p("e", 5, "研发", 0.5),
      p("f", 2),
    ],
    t,
  );
  const pick = (ids) => batchCapacity(data, ids)(t, day(4), "", "");
  assert.equal(pick(["f", "a", "b", "d", "c", "e"]).owner, "d");
  assert.equal(pick(["b", "a"]).owner, "b");
  const other = pick(["e", "a"]);
  assert.equal(other.owner, "a");
  assert.match(other.warnings.join(""), /角色/);
  assert.match(pick(["f"]).blocked, /技能.*Go/);
  assert.match(pick(["过期"]).blocked, /成员/);
});

test("技能或可用量不足时不降级指派，不占用后续独立任务的资源", () => {
  const t = task("t");
  const data = setup(
    [
      person("a", {
        rate: 0,
        windows: [{ from: day(4), to: day(4), rate: 0.5 }],
      }),
    ],
    t,
  );
  const place = batchCapacity(data, ["a"]);
  assert.match(place(t, day(4), "", "").blocked, /人力|投入/);
  const short = task("short", { days: 0.5 });
  assert.equal(place(short, day(4), "", "").result.start, day(4));
  assert.match(place(short, day(4), "", "").blocked, /人力|投入/);
  assert.match(place(short, "2099-12-31", "", "").blocked, /人力|投入/);
});

test("开工和完成下限同时生效，保留收尾日正投入，排除前导空白", () => {
  const a = task("a");
  const b = task("b", { days: 0.2 });
  const data = setup(
    [person("p", { windows: [{ from: day(7), to: day(7), rate: 0.3 }] })],
    a,
    b,
  );
  const place = batchCapacity(data, ["p"]);
  const first = place(a, day(4), day(6), day(7));
  assert.deepEqual(first.result.slots, [
    { day: day(6), load: 0.7 },
    { day: day(7), load: 0.3 },
  ]);
  const second = place(b, day(4), "", day(11));
  assert.equal(second.result.start, day(11));
  assert.equal(second.profile, undefined);
  publish(data, [first, second]);
});

test("双阶段按完整交付选择成员，实际占用修复曲线且保留测试等待的人力", () => {
  const a = task("a", {
    days: 2,
    delivery: {
      testDays: 1,
      unit: "work",
      strategy: "custom",
      profile: [0, 1],
      repair: 1,
    },
  });
  const b = task("b", { days: 2 });
  const data = setup(
    [
      person("a", { windows: [{ from: day(6), to: day(8), rate: 0 }] }),
      person("b", { windows: [{ from: day(4), to: day(4), rate: 0 }] }),
    ],
    a,
    b,
  );
  const place = batchCapacity(data, ["a", "b"]);
  const first = place(a, day(4), "", "");
  assert.equal(first.owner, "b");
  assert.equal(first.result.release, day(5));
  assert.deepEqual(first.result.repairSlots, [{ day: day(7), load: 1 }]);
  const second = place(b, day(6), "", "");
  assert.equal(second.owner, "b");
  assert.deepEqual(second.result.slots, [
    { day: day(6), load: 1 },
    { day: day(8), load: 1 },
  ]);
  publish(data, [first, second]);
});

test("自然日验收可在休息日结束，日期上限之外的交付不得返回部分结果", () => {
  const t = task("a", {
    delivery: {
      testDays: 2,
      unit: "calendar",
      strategy: "parallel",
      repair: 0,
    },
  });
  const data = setup([person("p")], t);
  const place = batchCapacity(data, ["p"]);
  assert.equal(place(t, day(8), "", day(10)).result.end, day(10));
  assert.match(place(t, "2099-12-31", "", "").blocked, /2099/);
});

test("低可用人力不能承接固定修复峰值，临时增援与周末补班可补足", () => {
  const a = task("a", {
    days: 1.25,
    delivery: {
      testDays: 1,
      unit: "work",
      repair: 1,
      strategy: "custom",
      profile: [1],
    },
  });
  const worker = person("p", { rate: 0.25 });
  const data = setup([worker], a);
  data.calendar[day(9)] = true;
  assert.match(
    batchCapacity(data, ["p"])(a, day(8), "", "").blocked,
    /修复.*1 人日/,
  );
  worker.windows.push({ from: day(9), to: day(9), rate: 1 });
  const offer = batchCapacity(data, ["p"])(a, day(8), "", "");
  assert.equal(offer.result.release, day(8));
  assert.deepEqual(offer.result.repairSlots, [{ day: day(9), load: 1 }]);
  publish(data, [offer]);
});

test("远期完成下限之前的等待不占用任务的 3600 个工作日额度", () => {
  const one = task("远期");
  const data = setup([person("甲")], one);
  const offer = batchCapacity(data, ["甲"])(one, day(4), "", "2042-01-06");
  assert.equal(offer.result?.start, "2042-01-06", offer.blocked);
  assert.equal(offer.result.end, "2042-01-06");
  publish(data, [offer]);
});

test("远期完成下限落在休息日时，从下一个可投入日交付", () => {
  const one = task("远期");
  const data = setup([person("甲")], one);
  data.calendar["2042-01-06"] = false;
  const offer = batchCapacity(data, ["甲"])(one, day(4), "", "2042-01-06");
  assert.equal(offer.result?.end, "2042-01-07", offer.blocked);
  publish(data, [offer]);
});

test("远期完成下限当天无可用人力，保留可提前投入的部分，后移收尾日", () => {
  const one = task("远期", { days: 2 });
  const closing = "2042-01-06";
  const data = setup(
    [
      person("甲", {
        windows: [{ from: closing, to: closing, rate: 0 }],
      }),
    ],
    one,
  );
  const offer = batchCapacity(data, ["甲"])(one, day(4), "", closing);
  assert.equal(offer.result?.end, "2042-01-07", offer.blocked);
  assert.ok(offer.result.slots[0].day < closing);
  publish(data, [offer]);
});
