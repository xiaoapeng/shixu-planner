import test from "node:test";
import assert from "node:assert/strict";
import { sample } from "../src/domain/sample.ts";
import { analyze, availability, projectConflicts } from "../src/domain/plan.ts";
import {
  filterItems,
  toggleOption,
  scheduleRow,
  facetValues,
} from "../src/domain/scheduleFilters.ts";
test("复合执行状态与并存风险按单项和组合筛选均只计一次，隐藏反馈不计数", () => {
  const item = analyze(sample()).items.get("at0");
  item.task.delivery = {
    repair: 1,
    testDays: 1,
    unit: "work",
    strategy: "parallel",
  };
  const row = (visible, status) =>
    scheduleRow(item, "2027-01-04", false, ["阶段超期", "前置冲突"], visible, {
      status,
    });
  const blocked = row(true, "blocked");
  assert.deepEqual(
    new Set(facetValues(blocked, "progress")),
    new Set(["开发中", "开发中 · 受阻", "受阻"]),
  );
  assert.equal(
    filterItems([blocked], {
      progress: ["受阻", "开发中"],
      flags: ["前置冲突", "阶段超期"],
    }).length,
    1,
  );
  assert.equal(filterItems([blocked], { flags: ["前置冲突"] }).length, 1);
  assert.equal(
    filterItems([row(true, "review")], { progress: ["待验收"] }).length,
    1,
  );
  assert.deepEqual(facetValues(row(false, "blocked"), "progress"), []);
  for (const mode of ["event", "wait", "unknown"]) {
    const special = {
      ...item,
      task: { ...item.task, mode, owner: "", delivery: undefined },
    };
    assert.equal(
      scheduleRow(special, "2027-01-04", false, undefined, false).owner,
      "",
    );
  }
});
test("已完成项退出特性冲突和项目冲突，原占用及其他项目预警不变，撤回完成时恢复", () => {
  const data = sample(),
    project = data.projects[0];
  const before = analyze(data);
  const cell = before.conflicts.find(
    (c) => c.person.id === "p2" && c.day === "2027-01-11",
  );
  const done = cell.items.find((x) => x.item.project.id === project.id).item
    .task;
  const other = cell.items.find((x) => x.item.project.id !== project.id).item
    .task;
  assert.ok(before.errors.has(done.id));
  done.actual = "2027-01-11";
  const after = analyze(data);
  assert.ok(!after.errors.has(done.id));
  assert.ok(after.errors.has(other.id));
  assert.equal(after.conflicts.length, before.conflicts.length);
  assert.equal(after.cells.get("p2/2027-01-11").used, 2);
  assert.equal(availability(other, after, cell.day).free, 0);
  assert.ok(
    !projectConflicts(after, project.id).some(
      (c) => c.person.id === "p2" && c.day === cell.day,
    ),
  );
  delete done.actual;
  assert.ok(analyze(data).errors.has(done.id));
});
test("同一维度任选，跨维度同时满足，反馈不可见时不猜测状态，公共投入不冒充特性", () => {
  const inputs = [
    {
      id: "a",
      owner: "a",
      schedule: "已排期",
      completion: "未完成",
      flags: ["人力冲突", "已逾期"],
      type: "工作",
      progress: "受阻",
    },
    {
      id: "b",
      owner: "b",
      schedule: "已排期",
      completion: "已完成",
      flags: [],
      type: "工作",
    },
    {
      id: "c",
      owner: "a",
      schedule: "未排期",
      completion: "未完成",
      flags: [],
      type: "事件",
    },
    {
      id: "d",
      owner: "d",
      schedule: "已排期",
      flags: ["人力冲突"],
      type: "公共投入",
    },
  ];
  const matches = (f) => filterItems(inputs, f).map((x) => x.id);
  let f = toggleOption({}, "owner", "a");
  f = toggleOption(f, "owner", "b");
  assert.deepEqual(matches(f), ["a", "b", "c"]);
  assert.deepEqual(
    matches({ ...f, schedule: ["已排期"], flags: ["人力冲突"] }),
    ["a"],
  );
  assert.deepEqual(matches({ progress: ["未开始", "受阻"] }), ["a"]);
  assert.deepEqual(matches({ flags: ["人力冲突"] }), ["a", "d"]);
  assert.deepEqual(matches({ completion: ["未完成"] }), ["a", "c"]);
  assert.deepEqual(
    toggleOption(toggleOption(f, "owner", "a"), "owner", "b"),
    {},
  );
});
