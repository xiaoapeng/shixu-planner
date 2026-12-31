import {
  changedBatchPeers,
  compareVersionTrees,
  fixedStudioChanges,
  studioChanges,
} from "../src/domain/versionTree.ts";
import { studioScope } from "../src/domain/studioCapacity.ts";
import { refreshStudioCalendar } from "../src/domain/studioCalendar.ts";
import { comparedWorkLabels, workLabels } from "../src/domain/workLabels.ts";
import { memberLabels } from "../src/domain/names.ts";
import {
  createStudioBoard,
  makeStudio,
  replay,
  replayWithSteps,
  run,
  rebaseActions,
  projectSignature,
  describeChanges,
} from "../src/ui/studio/draft.ts";
import test from "node:test";
import assert from "node:assert/strict";
import {
  groupStudioTasks,
  linkStudioTasks,
  markStudioFixed,
  mergeStudioBatches,
  moveStudioPriority,
  normalizeStudio,
  splitStudioBatch,
  studioGraph,
  studioOrderIntent,
  studioRanges,
  unlinkStudioTasks,
} from "../src/domain/studioOrder.ts";

const day = (d) => "2027-01-" + String(d).padStart(2, "0");
const edge = (id) => ({ id, lag: 0 });
const task = (id) => ({
  id,
  name: id,
  owner: "dev",
  days: 1,
  rate: 1,
  start: day(4),
});
const project = (id, names) => ({
  id,
  name: id,
  from: day(1),
  to: day(31),
  phases: [],
  marks: [],
  features: [
    { id: id + "-feature", name: id + "组", color: 0, tasks: names.map(task) },
  ],
});
const data = (...names) => ({
  people: ["dev", "test"].map((id) => ({
    id,
    name: id,
    rate: 1,
    windows: [],
    color: 0,
    role: "",
  })),
  projects: [project("p", names)],
  calendar: {},
});
const layout = (d) => d.projects[0].studio;
const tasks = (d) => d.projects[0].features[0].tasks;

test("负责人名称区分未指派、同名成员和同名任务", () => {
  const d = data("a");
  const p = d.projects[0];
  tasks(d)[0].name = d.people[0].name = "未指派";
  const ctx = makeStudio(d, p, day(1));
  assert.equal(ctx.person(""), "未指派");
  assert.equal(ctx.person("dev"), "未指派 · 编号 dev");
  assert.equal(ctx.person("test"), "test");
  assert.equal(ctx.label("a", true), "未指派");
  for (const member of d.people) member.name = "开发";
  const same = makeStudio(d, p, day(1));
  assert.equal(same.person("dev"), "开发 · 编号 dev");
  assert.equal(same.person("test"), "开发 · 编号 test");
});

test("成员与任务在界面折叠空白后同名，改派和历史按编号区分且保留输入", () => {
  for (const space of ["  ", "\t", "\n", "\r\n"]) {
    const d = data("a", "b");
    const p = d.projects[0];
    d.people[0].name = "林 晓";
    d.people[1].name = "林" + space + "晓";
    tasks(d)[0].name = "交 付";
    tasks(d)[1].name = "交" + space + "付";
    const original = structuredClone(d);
    const ctx = makeStudio(d, p, day(1));
    assert.equal(ctx.person("dev"), "林 晓 · 编号 dev");
    assert.equal(ctx.person("test"), "林 晓 · 编号 test");
    const labels = workLabels(d);
    for (const id of ["a", "b"]) {
      assert.ok(ctx.label(id, true).endsWith(" · 编号 " + id));
      assert.ok(labels.get(id).path.endsWith(" · 编号 " + id));
    }
    assert.deepEqual(d, original);
  }
});

test("排期、改派和版本对比按显示效果区分同名项，保留原文与表情", () => {
  for (const [left, right] of [
    ["开发", "开\u200b发"],
    ["开发", "开\u2060发"],
    ["开发", "开\ufeff发"],
    ["Café", "Cafe\u0301"],
    ["Café", "Cafe\u200b\u0301"],
  ]) {
    const d = data("a", "b", "c");
    const [a, b, c] = tasks(d);
    a.name = d.people[0].name = left;
    b.name = d.people[1].name = right;
    c.name = "👩‍💻";
    const input = structuredClone(d);
    const ctx = makeStudio(d, d.projects[0], day(1));
    assert.equal(ctx.person("dev"), left + " · 编号 dev");
    assert.equal(ctx.person("test"), right + " · 编号 test");
    assert.equal(ctx.label("c", true), c.name);
    for (const t of [a, b]) {
      assert.ok(ctx.label(t.id, true).endsWith(t.name + " · 编号 " + t.id));
      assert.ok(ctx.dependencyPath(t.id).endsWith(t.name + "（" + t.id + "）"));
      assert.equal(workLabels(d).get(t.id).name, t.name + " · 编号 " + t.id);
    }
    assert.deepEqual(d, input);
  }
});

test("同形人名跨版本按不同编号查重，区分手写编号和待分配提示", () => {
  const before = [{ id: "a", name: "开发" }];
  const after = [{ id: "b", name: "开\u200b发" }];
  assert.equal(memberLabels(before, after).get("a"), "开发 · 编号 a");
  assert.equal(memberLabels(after, before).get("b"), "开\u200b发 · 编号 b");
  assert.equal(
    memberLabels(before, [{ ...after[0], id: "a" }]).get("a"),
    "开发",
  );
  const names = memberLabels([
    { id: "c", name: "开发 · 编\u200b号 a" },
    { id: "d", name: "待\u200b分配" },
  ]);
  assert.equal(names.get("c"), "「开发 · 编\u200b号 a」 · 编号 c");
  assert.equal(names.get("d"), "待\u200b分配 · 编号 d");
});

test("路径与短名称按界面可见空白核对，不会混淆同名父级下的任务", () => {
  const d = data("a", "b", "c");
  const p = d.projects[0];
  const [a, b, c] = tasks(d);
  a.name = c.name = "交付";
  b.name = "平  台 / 交付";
  p.features = [
    { id: "left", name: "平 台", color: 0, tasks: [a] },
    { id: "right", name: "平\t台", color: 1, tasks: [b, c] },
  ];
  const ctx = makeStudio(d, p, day(1));
  const labels = workLabels(d);
  for (const id of ["a", "c"]) {
    assert.ok(ctx.label(id, true).endsWith(" · 编号 " + id));
    assert.ok(labels.get(id).path.endsWith(" · 编号 " + id));
  }
  assert.equal(
    ctx.label("b", true).replace(/\s+/g, " "),
    "平 台 / 平 台 / 交付",
  );
});

test("跨版本调换或复用姓名时标明两侧成员编号，同一成员未改名不重复标号", () => {
  const before = [
    { id: "p0", name: "林 晓" },
    { id: "p1", name: "韩云" },
    { id: "p2", name: "周宁" },
  ];
  for (const oldName of ["周宁", "已转组", null]) {
    const after = [
      ...(oldName ? [{ id: "p0", name: oldName }] : []),
      before[1],
      { id: "p2", name: "林\t晓" },
    ];
    const oldLabels = memberLabels(before, after);
    const newLabels = memberLabels(after, before);
    assert.equal(oldLabels.get("p0"), "林 晓 · 编号 p0");
    assert.equal(newLabels.get("p2"), "林 晓 · 编号 p2");
    assert.equal(oldLabels.get("p1"), "韩云");
    assert.equal(newLabels.get("p1"), "韩云");
    assert.equal(memberLabels(before).get("p0"), "林 晓");
    assert.equal(memberLabels(after).get("p2"), "林 晓");
  }
});

test("历史对比按两版同批任务的名称和路径区分移出与加入，同一项不追加编号", () => {
  const before = data("a", "b", "c");
  tasks(before)[0].name = "交 付";
  for (const remove of [true, false]) {
    const after = structuredClone(before);
    tasks(after)[2].name = "交  付";
    tasks(after)[0].name = "改名";
    if (remove) tasks(after).shift();
    const [oldLabels, newLabels] = comparedWorkLabels(before, after);
    assert.match(oldLabels.get("a").path, /编号 a$/);
    assert.match(newLabels.get("c").path, /编号 c$/);
    assert.equal(oldLabels.get("b").repeated, false);
    assert.equal(newLabels.get("b").name, "b");
    assert.equal(workLabels(before).get("a").name, "交 付");
  }
});

test("成员姓名本身包含编号时，不能冒用另一个人的显示名称", () => {
  const d = data("a");
  for (const name of ["周宁", "未指派"]) {
    d.people[0].name = d.people[1].name = name;
    const label = name + " · 编号 dev";
    d.people[2] = { ...d.people[0], id: "other", name: label };
    const ctx = makeStudio(d, d.projects[0], day(1));
    assert.equal(ctx.person("dev"), label);
    assert.notEqual(ctx.person("other"), label);
    assert.match(ctx.person("other"), /编号 other$/);
  }
});

test("旧项目按树顺序载入根任务及子任务，独立优先级不改动特性树或输入", () => {
  const d = data("a", "b");
  const p = d.projects[0];
  p.rootTasks = [{ ...task("r"), order: 0 }];
  const before = structuredClone(d);
  assert.deepEqual(normalizeStudio(d, p), {
    order: ["r", "a", "b"],
    batches: [],
    fixed: [],
  });
  const next = moveStudioPriority(d, "p", "b", "r");
  assert.deepEqual(layout(next).order, ["b", "r", "a"]);
  assert.deepEqual(next.projects[0].features, p.features);
  assert.deepEqual(d, before);
  const stored = structuredClone(next);
  stored.projects[0].rootTasks = [task("new")];
  assert.deepEqual(normalizeStudio(stored, stored.projects[0]).order, [
    "b",
    "a",
    "new",
  ]);
  assert.throws(() => moveStudioPriority(d, "p", "a", "missing"), /执行项/);
});

test("划选按优先级分段，拆出中项、批量拆分、同人相邻合并与移出保留排期", () => {
  const d = data("a", "b", "c", "d", "e");
  assert.deepEqual(studioRanges(["a", "b", "c", "d"], ["d", "a", "d", "b"]), [
    ["a", "b"],
    ["d"],
  ]);
  const first = groupStudioTasks(d, "p", ["a", "b", "e", "c"]);
  const independent = { order: [..."abcde"], fixed: [], batches: [] };
  assert.deepEqual(layout(first), {
    ...independent,
    batches: [["a", "b", "c"]],
  });
  const split = splitStudioBatch(first, "p", "b");
  assert.deepEqual(layout(split), independent);
  const merged = mergeStudioBatches(split, "p", "a", "b");
  assert.deepEqual(layout(merged), { ...independent, batches: [["a", "b"]] });
  assert.throws(() => mergeStudioBatches(merged, "p", "b", "e"), /相邻/);
  assert.throws(() => mergeStudioBatches(merged, "p", "a", "b"), /不同/);
  assert.throws(() => mergeStudioBatches(merged, "p", "c", "c"), /不同/);
  assert.deepEqual(
    layout(mergeStudioBatches(merged, "p", "b", "c")),
    layout(first),
  );
  const detached = splitStudioBatch(first, "p", "b", "detach");
  assert.deepEqual(layout(detached), independent);
  assert.deepEqual(
    layout(splitStudioBatch(first, "p", "a", "all")),
    layout(split),
  );
  for (const plan of [first, split, merged, detached])
    assert.deepEqual(tasks(plan), tasks(d));
  assert.equal(layout(d), undefined);
});

test("改派、日期状态变化及固定投入引起分段，工作日历改变时移除失效标记", () => {
  const d = data("a", "b", "c", "d", "e");
  const before = groupStudioTasks(d, "p", ["a", "b", "c", "d", "e"]);
  tasks(before)[3].owner = "test";
  tasks(before)[4].start = "";
  assert.deepEqual(normalizeStudio(before, before.projects[0]), {
    order: [..."abcde"],
    fixed: [],
    batches: [["a", "b", "c"]],
  });
  assert.throws(() => mergeStudioBatches(before, "p", "c", "d"), /负责人/);
  tasks(before)[4].owner = "test";
  assert.throws(() => mergeStudioBatches(before, "p", "d", "e"), /未排期/);
  const period = { from: day(2), to: day(8), rate: 0.1 };
  Object.assign(tasks(before)[1], { start: period.from, days: 0.5, rate: 0.1 });
  const fixed = markStudioFixed(before, "p", "b", period);
  assert.deepEqual(layout(fixed).fixed, [{ id: "b", ...period }]);
  assert.deepEqual(layout(fixed).batches, []);
  assert.deepEqual(layout(fixed).order, [..."abcde"]);
  assert.throws(() => groupStudioTasks(fixed, "p", ["b"]), /固定/);
  assert.throws(() => mergeStudioBatches(fixed, "p", "a", "b"), /固定/);
  assert.throws(() => mergeStudioBatches(fixed, "p", "b", "c"), /固定/);
  assert.deepEqual(layout(markStudioFixed(fixed, "p", "b", null)).fixed, []);
  fixed.calendar[day(3)] = true;
  assert.deepEqual(normalizeStudio(fixed, fixed.projects[0]).fixed, []);
  assert.throws(() => markStudioFixed(fixed, "p", "b", period), /固定/);
});

test("固定投入按区间复用工作日数，逐项核对投入率和总量，改历后重新计算", () => {
  const rows = [
    // 起止日相同，日投入不同。周六补班时共六天，否则五天。
    ["a", 4, 9, 0.1, 0.6],
    ["b", 4, 8, 0.2, 1],
    ["c", 4, 9, 0.2, 1.2],
    ["d", 4, 9, 0.1, 0.5],
    ["e", 4, 9, 0.101, 0.6],
    ["f", 2, 3, 0.1, 0.1],
    ["g", 2, 3, 0.2, 0.2],
  ];
  const order = rows.map(([id]) => id);
  const d = data(...order);
  const p = d.projects[0];
  const fixed = rows.map(([id, start, end, rate, days], i) => {
    const from = day(start);
    Object.assign(tasks(d)[i], { start: from, rate, days });
    return { id, from, to: day(end), rate };
  });
  p.studio = { order, fixed, batches: [] };
  let scans = 0;
  d.calendar = new Proxy(
    { [day(9)]: true },
    {
      ownKeys(target) {
        scans++;
        return Reflect.ownKeys(target);
      },
    },
  );
  const ids = () => normalizeStudio(d, p).fixed.map((item) => item.id);
  assert.deepEqual(ids(), ["a", "b", "c"]);
  assert.equal(scans, 1);
  d.calendar[day(9)] = false;
  d.calendar[day(3)] = true;
  scans = 0;
  assert.deepEqual(ids(), ["b", "d", "f", "g"]);
  assert.equal(scans, 1);
});

test("反向连线移动整批及受牵连的下游，内部反向只移动本批成员，禁止越过前置", () => {
  const d = data("a", "b", "c", "d", "e", "f");
  tasks(d)[2].predecessors = [edge("b")];
  let p = groupStudioTasks(d, "p", ["a", "b"]);
  p = groupStudioTasks(p, "p", ["d", "e"]);
  const n = linkStudioTasks(p, "p", "d", "a");
  assert.deepEqual(layout(n).order, ["d", "e", "a", "b", "c", "f"]);
  assert.deepEqual(layout(n).batches, [
    ["d", "e"],
    ["a", "b"],
  ]);
  assert.equal(tasks(p)[0].predecessors, undefined);
  assert.equal(tasks(n)[0].predecessors[0].id, "d");
  assert.equal(tasks(n)[0].predecessors[0].type ?? "FS", "FS");
  assert.throws(() => linkStudioTasks(n, "p", "d", "a"), /重复|已存在/);
  assert.throws(() => linkStudioTasks(n, "p", "a", "d"), /循环/);
  assert.throws(() => moveStudioPriority(n, "p", "a", "d"), /前置/);
  const m = linkStudioTasks(n, "p", "b", "a");
  assert.deepEqual(layout(m).batches, [
    ["d", "e"],
    ["b", "a"],
  ]);
  assert.deepEqual(layout(unlinkStudioTasks(m, "p", "b", "a")), layout(m));
  const moved = moveStudioPriority(n, "p", "f", "a");
  assert.deepEqual(layout(moved).order, ["d", "e", "f", "a", "b", "c"]);
});

test("批次间穿插前置可无任务环，提示先拆批，不能误判循环或默默拆散", () => {
  const d = data("a", "b", "c", "d");
  tasks(d)[3].predecessors = [edge("b")];
  const p = groupStudioTasks(groupStudioTasks(d, "p", ["a", "b"]), "p", [
    "c",
    "d",
  ]);
  assert.throws(() => linkStudioTasks(p, "p", "c", "a"), /拆/);
  const n = linkStudioTasks(splitStudioBatch(p, "p", "c"), "p", "c", "a");
  assert.deepEqual(layout(n).order, ["c", "a", "b", "d"]);
});

test("继承、汇总与跨项目依赖回到同一项目时保持前置在上，环路不能穿透", () => {
  const d = data("a", "b");
  const p = d.projects[0];
  const q = project("q", ["remote"]);
  d.projects.push(q);
  p.rootTasks = [task("last"), task("first")];
  p.rootTasks[0].predecessors = [edge("q-feature")];
  q.features[0].predecessors = [edge("p-feature")];
  p.features[0].predecessors = [edge("first")];
  const current = normalizeStudio(d, p);
  assert.deepEqual(current.order, ["first", "a", "b", "last"]);
  assert.deepEqual(normalizeStudio(d, p, studioGraph(d)), current);
  assert.throws(() => linkStudioTasks(d, "p", "last", "a"), /循环/);
  assert.throws(() => moveStudioPriority(d, "p", "last", "a"), /前置/);
  assert.throws(() => unlinkStudioTasks(d, "p", "first", "a"), /直接|继承/);
  assert.throws(() => linkStudioTasks(d, "p", "last", "remote"), /本项目/);
});

test("连续调序不重复扫描外项目，跨项目汇总依赖仍约束整组双向移动", () => {
  const d = data("a", "b", "c", "d", "e", "f");
  const p = d.projects[0];
  const q = project("q", ["remote"]);
  d.projects.push(q);
  p.rootTasks = [task("last")];
  p.rootTasks[0].predecessors = [edge("q-feature")];
  const batches = [
    ["a", "b"],
    ["c", "d"],
    ["e", "f"],
  ];
  p.studio = { order: [..."abcdef", "last"], batches, fixed: [] };
  let reads = 0;
  Object.defineProperty(q.features[0], "predecessors", {
    get() {
      reads++;
      return [edge("p-feature")];
    },
  });
  const base = { data: d, pid: "p", day: day(1), revision: 2 };
  const move = (id, target) => ({ kind: "priority", id, target });
  const actions = batches.map(([id, target]) => move(id, target));
  const original = structuredClone(p);
  const commands = replay(base, actions, true).actions;
  reads = 0;
  replay(base, commands.slice(0, 1));
  const single = reads;
  reads = 0;
  const past = [];
  const result = replay(base, commands, false, past);
  assert.equal(reads, single);
  assert.deepEqual(result.project.studio.order, [..."badcfe", "last"]);
  assert.deepEqual(past.map((item) => item.project.studio.order), [
    [..."abcdef", "last"],
    [..."bacdef", "last"],
    [..."badcef", "last"],
  ]);
  const completed = { ...base, data: { ...d, projects: [result.project, q] } };
  const saved = structuredClone(result.project);
  reads = 0;
  replay(completed, commands.slice(0, 1));
  const once = reads;
  reads = 0;
  assert.deepEqual(replay(completed, commands).actions, []);
  assert.deepEqual(result.project, saved);
  assert.equal(reads, once);
  for (const invalid of [move("last", "c"), move("a", "last")])
    assert.throws(
      () => replay(base, [...actions, invalid], true),
      /第 4 步.*last.*前置/,
    );
  assert.deepEqual(p, original);
});

test("调序中新增、解除前置后立即按新关系检查，重复移动不改写撤销快照", () => {
  const d = data("a", "b", "c", "d", "e", "f");
  tasks(d)[5].predecessors = [edge("e")];
  const base = { data: d, pid: "p", day: day(1), revision: 2 };
  const first = { kind: "priority", id: "a", target: "b" };
  const second = { kind: "priority", id: "d", target: "c" };
  const link = { kind: "link", id: "c", target: "d" };
  assert.throws(
    () => replay(base, [first, link, second], true),
    /第 3 步.*d.*前置/,
  );
  tasks(d)[3].predecessors = [edge("c")];
  const changes = [first, { ...link, kind: "unlink" }, second];
  const result = replay(base, changes, true);
  const again = [...result.actions, result.actions.at(-1)];
  const past = [];
  const restored = replay(base, again, true, past);
  assert.deepEqual(restored.project.studio.order, [..."badcef"]);
  assert.deepEqual(restored.actions, result.actions);
  assert.deepEqual(past[2].project.studio.order, [..."bacdef"]);
});

test("调序受阻指出批次中真正受前置限制的同名执行项", () => {
  for (const i of [0, 1]) {
    const d = data("a", "b", "c");
    const [a, b] = tasks(d);
    a.name = b.name = "开发";
    tasks(d)[i].predecessors = [edge("c")];
    d.projects[0].studio = {
      order: ["c", "a", "b"],
      batches: [["a", "b"]],
      fixed: [],
    };
    assert.throws(
      () => moveStudioPriority(d, "p", "c", "a"),
      new RegExp("开发 · 编号 " + tasks(d)[i].id + "」的前置"),
    );
  }
});

test("循环依赖区分同路径的执行项和跨项目的同名中继，拒绝时不改计划", () => {
  const d = data("a", "b", "c");
  for (const t of tasks(d)) {
    t.name = "开发";
    if (t.id !== "a") t.predecessors = [edge("a")];
  }
  const before = structuredClone(d);
  for (const id of ["b", "c"]) {
    assert.throws(
      () => linkStudioTasks(d, "p", id, "a"),
      (e) => {
        assert.match(e.message, /循环依赖/);
        assert.ok(e.message.includes("编号 " + id));
        assert.ok(e.message.includes("编号 a"));
        assert.ok(!e.message.includes("编号 " + (id === "b" ? "c" : "b")));
        return true;
      },
    );
  }
  assert.deepEqual(d, before);
  const cross = data("start", "end");
  let from = "start";
  for (const id of ["q", "r"]) {
    const p = project(id, ["t" + id]);
    p.features[0].name = "阶段任务";
    p.features[0].tasks[0].name = "中继";
    p.features[0].tasks[0].predecessors = [edge(from)];
    from = p.features[0].tasks[0].id;
    cross.projects.push(p);
  }
  tasks(cross)[1].predecessors = [edge(from)];
  assert.throws(
    () => linkStudioTasks(cross, "p", "end", "start"),
    (e) => {
      assert.ok(e.message.includes("q / 阶段任务 / 中继"));
      assert.ok(e.message.includes("r / 阶段任务 / 中继"));
      assert.doesNotMatch(e.message, /编号/);
      return true;
    },
  );
});

test("预览要明确告知跨项目依赖引发的其他项目调序和拆批，保留输入原样", async () => {
  const { affectedStudioLayouts } = await import(
    "../src/domain/studioReconcile.ts"
  );
  const d = data("a", "b");
  const other = project("q", ["x", "z", "y"]);
  d.projects.push(other);
  tasks(d)[0].predecessors = [edge("y")];
  other.features[0].tasks[0].predecessors = [edge("b")];
  other.studio = { order: ["x", "z", "y"], batches: [["x", "z"]], fixed: [] };
  const linked = linkStudioTasks(d, "p", "a", "b");
  const snapshot = structuredClone(linked);
  assert.deepEqual(affectedStudioLayouts(d, "p"), []);
  const [impact] = affectedStudioLayouts(linked, "p");
  assert.equal(impact.project.id, "q");
  assert.deepEqual(impact.before.batches, [["x", "z"]]);
  assert.deepEqual(impact.after.order, ["z", "y", "x"]);
  assert.deepEqual(impact.after.batches, []);
  assert.deepEqual(linked, snapshot);
});

test("跨项目连线导致多处拆批时，预览和保存各只构建一次完整依赖图", async () => {
  const { affectedStudioLayouts, reconcileStudio } = await import(
    "../src/domain/studioReconcile.ts"
  );
  const before = data("a", "b");
  const peers = Array.from({ length: 8 }, (_, i) => {
    const ids = ["x", "z", "w", "y"].map((id) => id + i);
    const p = project("q" + i, ids);
    p.features[0].tasks[0].predecessors = [edge("b")];
    p.studio = {
      order: ids,
      batches: [ids.slice(0, 3), ...(i === 0 ? [ids.slice(3)] : [])],
      fixed: [],
    };
    return p;
  });
  tasks(before)[0].predecessors = peers.map((_, i) => edge("y" + i));
  before.projects.push(...peers, project("unrelated", ["outside"]));
  const linked = linkStudioTasks(before, "p", "a", "b");
  const original = structuredClone(linked);
  const saved = structuredClone(linked);
  const expected = peers.map((p) => normalizeStudio(linked, p));
  function scans(plan, run) {
    let reads = 0;
    const outside = plan.projects.at(-1).features[0].tasks[0];
    Object.defineProperty(outside, "predecessors", {
      configurable: true,
      get() {
        reads++;
        return undefined;
      },
    });
    run();
    return reads;
  }
  const single = scans(linked, () => studioGraph(linked));
  assert.ok(single > 0);
  const previewReads = scans(linked, () => {
    const changes = affectedStudioLayouts(linked, "p");
    assert.deepEqual(
      changes.map((c) => c.after),
      expected,
    );
    assert.deepEqual(linked, original);
  });
  const saveReads = scans(saved, () => reconcileStudio(before, saved));
  assert.deepEqual(
    saved.projects.slice(1, -1).map((p) => p.studio),
    expected,
  );
  assert.equal(previewReads, single);
  assert.equal(saveReads, single);
  const { authorize } = await import("../src/server/validate.ts");
  const projects = ["p", ...peers.map((p) => p.id)];
  assert.throws(
    () => authorize(before, saved, { projects: projects.slice(0, -1) }),
    { status: 403, message: "当前账号没有该操作的编辑权限" },
  );
  assert.doesNotThrow(() => authorize(before, saved, { projects }));
});

test("共享图调序等价于完整图独立计算，先释放外部前置，再按项目优先级挑选", () => {
  const d = data("a", "b");
  const p = project("q", ["z", "w"]);
  const external = project("later", ["gate"]);
  // The global walk delays z until the external project runs. For q alone
  // its gate is immediately available, while y must still precede x via a,b.
  p.features[0].tasks[0].predecessors = [edge("gate")];
  p.features.push(
    { id: "source", name: "汇总", color: 0, tasks: [task("y")] },
    {
      id: "target",
      name: "继承",
      color: 1,
      predecessors: [edge("b")],
      tasks: [task("x")],
    },
  );
  tasks(d)[0].predecessors = [edge("source")];
  tasks(d)[1].predecessors = [edge("a")];
  p.studio = {
    order: ["x", "z", "w", "y"],
    batches: [["x", "z", "w"]],
    fixed: [],
  };
  d.projects.push(p, external);
  const expected = normalizeStudio(d, p);
  assert.deepEqual(expected.order, ["z", "w", "y", "x"]);
  assert.deepEqual(expected.batches, [["z", "w"]]);
  const graph = studioGraph(d);
  assert.notDeepEqual(
    graph.order.filter((n) => n.task && n.project.id === p.id).map((n) => n.id),
    expected.order,
  );
  for (const q of [...d.projects, ...d.projects.toReversed()])
    assert.deepEqual(normalizeStudio(d, q, graph), normalizeStudio(d, q));
  assert.throws(() => linkStudioTasks(d, "q", "x", "y"), /循环依赖/);
});

test("跨项目拆批按成员核对，组数不变也能看见移出、解散和拆分", async () => {
  const { studioBatchSplits } = await import("../src/domain/studioReconcile.ts");
  const before = [
    ["legacy"],
    ["x", "z", "w"],
    ["a", "b"],
    ["c", "d", "e", "f", "g"],
    ["h", "i"],
  ];
  const after = [
    ["i", "h"],
    ["f", "g"],
    ["z", "w"],
    ["c", "d"],
  ];
  const snapshot = structuredClone({ before, after });
  assert.deepEqual(studioBatchSplits(before, after), [
    { number: 1, detached: ["x"], groups: [["z", "w"]] },
    { number: 2, detached: ["a", "b"], groups: [] },
    { number: 3, detached: ["e"], groups: [["f", "g"], ["c", "d"]] },
  ]);
  assert.deepEqual(studioBatchSplits([["a", "b"]], [["b", "a"]]), []);
  assert.deepEqual(studioBatchSplits([["a"]], []), []);
  assert.deepEqual({ before, after }, snapshot);
});

test("旁系项目仅有旧单项格式差异时不误报，真实调序及拆批仍与保存一致", async () => {
  const { affectedStudioLayouts, reconcileStudio } = await import(
    "../src/domain/studioReconcile.ts"
  );
  const before = data("a", "b");
  const other = project("q", ["x", "z", "y"]);
  before.projects.push(other);
  tasks(before)[0].predecessors = [edge("y")];
  other.features[0].tasks[0].predecessors = [edge("b")];
  other.studio = {
    order: ["x", "z", "y"],
    batches: [["x", "z"], ["y"]],
    fixed: [],
  };
  const renamed = structuredClone(before);
  renamed.projects[0].name = "本项目改名";
  assert.deepEqual(affectedStudioLayouts(renamed, "p"), []);
  reconcileStudio(before, renamed);
  assert.deepEqual(renamed.projects[1], other);
  const linked = linkStudioTasks(before, "p", "a", "b");
  const impacts = affectedStudioLayouts(linked, "p");
  assert.equal(impacts.length, 1);
  assert.equal(impacts[0].project.id, "q");
  assert.deepEqual(impacts[0].after, {
    order: ["z", "y", "x"],
    batches: [],
    fixed: [],
  });
  const saved = structuredClone(linked);
  reconcileStudio(before, saved);
  assert.deepEqual(saved.projects[1].studio, impacts[0].after);
});

test("调序重算按原方向定位，已生效时跳过，保留无关顺序和任务变更", () => {
  const d = data("a", "b", "c", "d");
  for (const [id, target] of [
    ["a", "b"],
    ["b", "a"],
  ]) {
    const intent = studioOrderIntent(
      normalizeStudio(d, d.projects[0]),
      id,
      target,
    );
    const other = moveStudioPriority(d, "p", "c", "d");
    tasks(other)[3].name = "异地修改";
    const next = moveStudioPriority(other, "p", id, target, intent);
    assert.deepEqual(layout(next).order, ["b", "a", "d", "c"]);
    assert.equal(tasks(next)[3].name, "异地修改");
    assert.equal(moveStudioPriority(next, "p", id, target, intent), next);
  }
});

test("重算跨批调序和批内调序保留方向，原批成员变化时拒绝扩大移动范围", () => {
  const d = data("a", "b", "c", "d", "e");
  const old = groupStudioTasks(groupStudioTasks(d, "p", ["a", "b"]), "p", [
    "c",
    "d",
  ]);
  for (const [id, target, expected] of [
    ["b", "d", ["c", "d", "a", "b", "e"]],
    ["a", "b", ["b", "a", "c", "d", "e"]],
  ]) {
    const intent = studioOrderIntent(layout(old), id, target);
    const next = moveStudioPriority(old, "p", id, target, intent);
    assert.deepEqual(layout(next).order, expected);
    assert.equal(moveStudioPriority(next, "p", id, target, intent), next);
    const changed = splitStudioBatch(old, "p", target, "all");
    assert.throws(
      () => moveStudioPriority(changed, "p", id, target, intent),
      /批次/,
    );
  }
});

test("旧调序草稿仅从原版恢复方向，同向重算不再产生待保存操作", () => {
  const base = {
    data: data("a", "b", "c"),
    pid: "p",
    day: day(1),
    revision: 1,
  };
  const old = [{ kind: "priority", id: "a", target: "b" }];
  const draft = replay(base, old, true);
  const current = {
    ...base,
    data: { ...base.data, projects: [draft.project] },
    revision: 2,
  };
  assert.throws(() => replay(current, old), /旧草稿/);
  assert.deepEqual(replay(current, draft.actions).actions, []);
});

test("拆批、移出和合批重算时不能扩大到其他成员", () => {
  const initial = groupStudioTasks(
    groupStudioTasks(data("a", "b", "c", "d"), "p", ["a", "b"]),
    "p",
    ["c", "d"],
  );
  const base = { data: initial, pid: "p", day: day(1), revision: 1 };
  for (const mode of ["all", "one", "detach"]) {
    const draft = replay(base, [{ kind: "split", id: "a", mode }], true);
    const merged = mergeStudioBatches(initial, "p", "a", "c");
    assert.throws(
      () => replay({ ...base, data: merged, revision: 2 }, draft.actions),
      /批次成员/,
    );
  }
  const split = splitStudioBatch(initial, "p", "c", "all");
  const merge = replay(
    { ...base, data: split },
    [{ kind: "merge", id: "a", target: "c" }],
    true,
  );
  assert.throws(
    () => replay({ ...base, revision: 2 }, merge.actions),
    /批次成员/,
  );
});

test("解除依赖只处理核对过的类型、间隔和准出约束", () => {
  const base = {
    data: data("a", "b", "c"),
    pid: "p",
    day: day(1),
    revision: 1,
  };
  tasks(base.data)[1].predecessors = [edge("a")];
  const draft = replay(base, [{ kind: "unlink", id: "a", target: "b" }], true);
  const current = structuredClone({ ...base, revision: 2 });
  for (const change of [{ type: "SS" }, { lag: 5 }, { gate: "release" }]) {
    tasks(current.data)[1].predecessors = [{ ...edge("a"), ...change }];
    assert.throws(() => replay(current, draft.actions), /依赖/);
  }
  tasks(current.data)[1].predecessors = [{ ...edge("a"), type: "FS" }];
  assert.equal(
    replay(current, draft.actions).project.features[0].tasks[1].predecessors,
    undefined,
  );
});

test("首次落位遇到他人已排期，不能变成按原曲线平移", () => {
  const d = data("a", "b");
  tasks(d)[0].start = "";
  const base = { data: d, pid: "p", day: day(1), revision: 1 };
  const draft = replay(
    base,
    [{ kind: "move", ids: ["a"], start: day(6) }],
    true,
  );
  const latest = structuredClone(base);
  tasks(latest.data)[0].start = day(11);
  assert.throws(() => replay(latest, draft.actions), /排期状态/);
  assert.equal(tasks(latest.data)[0].start, day(11));
});

test("重算仅跳过相同的直接连线，保留其他操作，异义关系拒绝覆盖", () => {
  const d = data("a", "b", "c", "d");
  const base = { data: d, pid: "p", day: day(1), revision: 1 };
  const commands = [
    { kind: "priority", id: "c", target: "d" },
    { kind: "link", id: "a", target: "b" },
  ];
  const draft = replay(base, commands, true);
  tasks(d)[1].predecessors = [edge("a")];
  const merged = replay(base, draft.actions);
  assert.equal(merged.actions.length, 1);
  assert.deepEqual(merged.project.studio.order, ["a", "b", "d", "c"]);
  tasks(d)[1].predecessors[0].lag = 1;
  assert.throws(() => replay(base, draft.actions), /依赖/);
});

test("历史对比区分优先级、批次、固定区间和无变化的新增布局", () => {
  const before = data("a", "b", "c", "d");
  const after = structuredClone(before);
  after.projects[0].studio = {
    order: ["a", "b", "c", "d"],
    batches: [],
    fixed: [],
  };
  assert.equal(studioChanges(before, after).size, 0);
  after.projects[0].studio = {
    order: ["b", "a", "c", "d"],
    batches: [["a", "c"]],
    fixed: [{ id: "d", from: day(4), to: day(4), rate: 1 }],
  };
  const diff = studioChanges(before, after);
  assert.deepEqual(diff.get("a").priority, [1, 2]);
  assert.deepEqual(diff.get("b").priority, [2, 1]);
  assert.equal(diff.get("c").batch[1].size, 2);
  assert.equal(diff.get("d").fixed[1].to, day(4));
  const saved = structuredClone(after);
  saved.projects[0].studio.fixed[0].to = day(5);
  assert.deepEqual([...studioChanges(after, saved).keys()], ["d"]);
});

test("固定投入区间按编号核对，周末延期、新增和移除各计一次", () => {
  const fixed = (id) => ({ id, from: day(29), to: day(29), rate: 0.4 });
  const old = { fixed: [fixed("a"), fixed("b"), fixed("c")] };
  const next = {
    fixed: [fixed("c"), { ...fixed("a"), to: day(31) }, fixed("d")],
  };
  const changes = fixedStudioChanges(old, next);
  assert.equal(changes.size, 3);
  assert.deepEqual(changes.get("a"), [old.fixed[0], next.fixed[1]]);
  assert.deepEqual(changes.get("b"), [old.fixed[1], undefined]);
  assert.deepEqual(changes.get("d"), [undefined, next.fixed[2]]);
});

test("历史按同批任务编号展示成员变动，批次序号和大小相同也能区分", () => {
  const before = data("a", "b", "c", "d");
  before.projects[0].studio = {
    order: ["a", "b", "c", "d"],
    batches: [["a", "b"]],
    fixed: [],
  };
  const after = structuredClone(before);
  after.projects[0].studio.batches = [["b", "c"]];
  const diff = studioChanges(before, after);
  const [old, next] = diff.get("b").batch;
  assert.deepEqual(changedBatchPeers("b", old, next), ["a"]);
  assert.deepEqual(changedBatchPeers("b", next, old), ["c"]);
  assert.deepEqual(changedBatchPeers("a", old, undefined), ["b"]);
  assert.deepEqual(changedBatchPeers("c", next, undefined), ["b"]);
  after.projects[0].studio.batches = [["b", "a"]];
  after.projects[0].studio.order = ["b", "a", "c", "d"];
  assert.equal(studioChanges(before, after).get("b").batch, undefined);
});

test("历史对比按版本复用旧计划的依赖图，双方都有布局时不建图", () => {
  const old = data("a", "aa");
  old.projects.push(project("q", ["b", "bb"]), project("r", ["c", "cc"]));
  const next = structuredClone(old);
  for (const p of next.projects) {
    const order = p.features[0].tasks.map((t) => t.id);
    p.studio = { order, batches: [order.slice()], fixed: [] };
  }
  let scans = 0;
  function track(data) {
    const [p, ...other] = data.projects;
    return {
      ...data,
      projects: [
        {
          ...p,
          get phases() {
            scans++;
            return p.phases;
          },
        },
        ...other,
      ],
    };
  }
  for (const [left, right] of [
    [old, next],
    [next, old],
  ]) {
    scans = 0;
    const changes = studioChanges(track(left), track(right));
    assert.deepEqual([...changes.keys()], ["a", "aa", "b", "bb", "c", "cc"]);
    for (const change of changes.values()) assert.ok(change.batch);
    assert.equal(scans, 1);
  }
  scans = 0;
  assert.equal(studioChanges(track(next), track(next)).size, 0);
  assert.equal(scans, 0);
  const legacy = structuredClone(next);
  for (const p of legacy.projects)
    p.studio.batches = p.studio.order.map((id) => [id]);
  assert.equal(studioChanges(old, legacy).size, 0);
  assert.equal(studioChanges(legacy, old).size, 0);
});

test("历史按整批成员比较，逆序不算换批，等量互换成员时两批全列出", () => {
  const ids = [..."abcdefgh"];
  const before = data(...ids);
  before.projects[0].studio = {
    order: ids,
    batches: [
      ["a", "b", "c"],
      ["d", "e", "f"],
      ["g", "h"],
    ],
    fixed: [],
  };
  const after = structuredClone(before);
  after.projects[0].name = "新项目名";
  assert.equal(studioChanges(before, after).size, 0);
  for (const [groups, expected] of [
    [
      [
        ["c", "b", "a"],
        ["d", "e", "f"],
        ["g", "h"],
      ],
      [],
    ],
    [
      [
        ["a", "b", "f"],
        ["d", "e", "c"],
        ["h", "g"],
      ],
      [..."abcdef"],
    ],
  ]) {
    after.projects[0].studio = {
      order: groups.flat(),
      batches: groups,
      fixed: [],
    };
    const changes = studioChanges(before, after);
    const affected = [...changes]
      .filter(([, change]) => change.batch)
      .map(([id]) => id);
    assert.deepEqual(affected, expected);
  }
});

test("历史摘要只扫描一次相同的新旧批次，拆批与展开仍各自显示正确成员", (t) => {
  const ids = [..."abcdefghij"];
  const before = data(...ids);
  before.projects[0].studio = { order: ids, batches: [ids], fixed: [] };
  const after = structuredClone(before);
  after.projects[0].studio.batches = [ids.slice(0, 4), ids.slice(4, 9)];
  const changes = studioChanges(before, after);
  const [old] = changes.get("a").batch;
  const scan = t.mock.method(old.ids, Symbol.iterator);
  const peers = (id, limit) =>
    changedBatchPeers(id, ...changes.get(id).batch, limit);
  for (const id of "abcd") assert.deepEqual(peers(id, 4), [..."efgh"]);
  for (const id of "efghi") assert.deepEqual(peers(id, 4), [..."abcd"]);
  assert.equal(scan.mock.callCount(), 2);
  assert.deepEqual(peers("b"), [..."efghij"]);
  assert.deepEqual(peers("f"), [..."abcdj"]);
  assert.deepEqual(peers("j", 4), [..."abcd"]);
  assert.deepEqual(peers("a", 2), [..."ef"]);
  assert.deepEqual(peers("e", 5), [..."abcdj"]);
});

test("多前置跨工作日时每项单列各自的约束日期", () => {
  const d = data("a", "b", "c");
  const [, b, c] = tasks(d);
  b.start = day(11);
  c.predecessors = [edge("a"), edge("b")];
  assert.deepEqual(
    makeStudio(d, d.projects[0], day(1))
      .issues.get("c")
      .filter((s) => s.startsWith("前置")),
    ["前置「a」，最早开工 2027-01-05", "前置「b」，最早开工 2027-01-12"],
  );
});

test("清除前重新核对每名负责人的日期和固定区间，无关标题可合并", () => {
  const base = { data: data("a", "b"), pid: "p", day: day(1), revision: 1 };
  const draft = replay(base, [{ kind: "release", ids: ["a"] }], true);
  const latest = structuredClone(base);
  const [a] = tasks(latest.data);
  a.name = "新名称";
  assert.equal(
    replay(latest, draft.actions).project.features[0].tasks[0].name,
    a.name,
  );
  for (const patch of [{ owner: "test" }, { start: day(5) }]) {
    Object.assign(a, task("a"), patch);
    assert.throws(() => replay(latest, draft.actions), /负责人|固定投入/);
  }
  Object.assign(a, task("a"));
  latest.data.projects[0].studio = {
    order: ["a", "b"],
    batches: [],
    fixed: [{ id: "a", from: day(4), to: day(4), rate: 1 }],
  };
  assert.throws(() => replay(latest, draft.actions), /固定投入/);
});

test("按原选项分配未指派任务，重算不能改派其他人的任务", () => {
  const base = { data: data("a", "b"), pid: "p", day: day(1), revision: 1 };
  for (const task of tasks(base.data))
    Object.assign(task, { owner: "", start: "" });
  const draft = replay(
    base,
    [{ kind: "assign", ids: ["a", "b"], owner: "dev" }],
    true,
  );
  tasks(base.data)[1].owner = "test";
  assert.throws(() => replay(base, draft.actions), /负责人/);
  assert.equal(tasks(base.data)[1].owner, "test");
});

test("试排跳过独立项目，保留候选人占用、公共投入、跨项目依赖和阶段截止", () => {
  const d = data("a", "b");
  const [p] = d.projects;
  const others = [
    "booked",
    "public",
    "source",
    "target",
    "phase",
    "unrelated",
  ].map((id) => project("project-" + id, [id]));
  d.projects.push(...others);
  for (const other of others) other.features[0].tasks[0].owner = "";
  others[0].features[0].tasks[0].owner = "test";
  others[1].overheads = [
    {
      id: "reserved",
      name: "预留",
      scope: "project",
      mode: "rate",
      rate: 0.25,
      owner: "test",
    },
  ];
  others[2].features[0].predecessors = [edge("b")];
  others[3].features[0].predecessors = [edge("source")];
  others[4].phases = [{ id: "cutoff", name: "阶段", date: day(1), color: 1 }];
  p.features[0].phaseDeadline = { id: "cutoff", advance: 0 };
  assert.deepEqual(
    studioScope(d, p.id, "test").projects,
    d.projects.slice(0, -1),
  );
  assert.deepEqual(studioScope(d, p.id).projects, [p, ...others.slice(2, 5)]);
  const assign = { kind: "assign", ids: ["a"], owner: "test" };
  assert.throws(() => run(d, p.id, day(1), assign));
  tasks(d)[0].start = "";
  const assigned = run(d, p.id, day(1), assign);
  const applied = run(assigned, p.id, day(1), {
    kind: "move",
    ids: ["a"],
    start: day(4),
  });
  assert.deepEqual(applied.projects.slice(1), others);
  assert.equal(tasks(applied)[0].start, day(5));
  assert.equal(tasks(applied)[0].profile[0], 0.75);
});

test("重算接受本草稿按新余量推导的日期，后续指派沿用新日期", () => {
  const base = { data: data("a", "b"), pid: "p", day: day(1), revision: 1 };
  for (const task of tasks(base.data)) task.start = "";
  const draft = replay(
    base,
    [
      { kind: "move", ids: ["a"], start: day(4) },
      { kind: "assign", ids: ["a"], owner: "test" },
    ],
    true,
  );
  tasks(base.data)[1].start = day(4);
  const next = replay(base, draft.actions);
  const changed = next.project.features[0].tasks[0];
  assert.equal(changed.start, day(5));
  assert.equal(changed.owner, "test");
  assert.deepEqual(replay(base, next.actions, true).project, next.project);
});

test("改派前后抵消的调序不参与重算，保留另一端的优先级", () => {
  const d = data("a", "b", "c", "d");
  d.projects[0].studio = {
    order: ["a", "b", "c", "d"],
    batches: [],
    fixed: [],
  };
  const base = { data: d, pid: "p", day: day(1), revision: 1 };
  for (const task of tasks(d)) Object.assign(task, { owner: "", start: "" });
  const rank = { kind: "priority", id: "a", target: "b" };
  const assign = { kind: "assign", ids: ["c"], owner: "dev" };
  for (const actions of [
    [assign, rank, rank],
    [rank, assign, rank],
    [rank, rank, assign],
  ]) {
    const draft = replay(base, actions, true);
    const latest = structuredClone(base);
    latest.data.projects[0].studio.order = ["c", "b", "d", "a"];
    const rebased = replay(latest, rebaseActions(base, draft));
    assert.deepEqual(
      rebased.project.studio.order,
      latest.data.projects[0].studio.order,
    );
    assert.equal(rebased.project.features[0].tasks[2].owner, "dev");
  }
});

test("独立项目内的前置与阶段不扩大试排范围，跨项目的出入边都保留", () => {
  const d = data("a", "b");
  const other = project("other", ["x", "y"]);
  const [x, y] = other.features[0].tasks;
  x.owner = y.owner = "test";
  y.predecessors = [edge("x")];
  other.phases = [{ id: "m", name: "阶段", date: day(4), color: 0 }];
  x.phaseDeadline = { id: "m", advance: 0 };
  d.projects.push(other);
  assert.equal(studioScope(d, "p").projects.length, 1);
  x.predecessors = [edge("a")];
  assert.equal(studioScope(d, "p"), d);
  delete x.predecessors;
  tasks(d)[0].predecessors = [edge("x")];
  assert.equal(studioScope(d, "p"), d);
});

test("连线因新版优先级变化需要跨批调序时返回待核对清单", () => {
  const base = {
    data: data("a", "b", "c", "d"),
    pid: "p",
    day: day(1),
    revision: 1,
  };
  const link = { kind: "link", id: "a", target: "b" };
  assert.equal(replay(base, [link]).linkReview?.length ?? 0, 0);
  base.data.projects[0].studio = {
    order: ["b", "c", "d", "a"],
    batches: [["b", "c"]],
    fixed: [],
  };
  const result = replay(base, [link]);
  assert.equal(result.linkReview.length, 4);
  assert.deepEqual(result.project.studio.order, ["d", "a", "b", "c"]);
  assert.deepEqual(base.data.projects[0].studio.order, ["b", "c", "d", "a"]);
});

test("重算冲突和连线确认使用原草稿步号，跳过回执前缀和抵消步骤后仍准确", () => {
  const d = data("a", "b", "c", "d", "e", "f");
  d.projects[0].studio = {
    order: ["a", "b", "c", "d", "e", "f"],
    batches: [],
    fixed: [],
  };
  const base = { data: d, pid: "p", day: day(1), revision: 1 };
  const prefix = { kind: "priority", id: "e", target: "f" };
  const swap = { kind: "priority", id: "a", target: "b" };
  const assign = { kind: "assign", ids: ["c"], owner: "test" };
  const link = { kind: "link", id: "a", target: "b" };
  for (const skip of [0, 1]) {
    const latest = structuredClone(base);
    latest.revision++;
    if (skip) latest.data.projects[0].studio.order.splice(4, 2, "f", "e");
    latest.data.projects[0].studio.order.splice(0, 2, "b", "a");
    tasks(latest.data)[2].owner = "";
    for (const [cancelled, stepOffset] of [
      [[], 0],
      [[swap, swap], 0],
      [[], 2],
      [[swap, swap], 2],
    ]) {
      const before = [...(skip ? [prefix] : []), ...cancelled];
      const step = stepOffset + before.length + 1;
      const plan = (action) =>
        rebaseActions(
          base,
          { ...replay(base, [...before, action], true), stepOffset },
          skip,
        );
      assert.throws(
        () => replay(latest, plan(assign)),
        new RegExp("第 " + step + " 步未完成。负责人"),
      );
      const next = replay(latest, plan(link));
      assert.deepEqual(
        next.linkReview.map((c) => c.step),
        [step, step],
      );
      assert.deepEqual(next.actions, [link]);
    }
  }
});

test("调序按每对任务的净变化重算，保留其他人对已抵消项的调整", () => {
  const d = data("a", "b", "c", "d");
  d.projects[0].studio = {
    order: ["a", "b", "c", "d"],
    batches: [],
    fixed: [],
  };
  const base = { data: d, pid: "p", day: day(1), revision: 1 };
  const ab = { kind: "priority", id: "a", target: "b" },
    cd = { kind: "priority", id: "c", target: "d" };
  for (const actions of [
    [cd, ab, ab],
    [ab, cd, ab],
    [ab, ab, cd],
  ]) {
    const draft = replay(base, actions, true);
    const latest = structuredClone(base);
    latest.data.projects[0].studio.order = ["b", "a", "c", "d"];
    const clean = rebaseActions(base, draft);
    assert.equal(clean.length, 1);
    assert.deepEqual(replay(latest, clean).project.studio.order, [
      "b",
      "a",
      "d",
      "c",
    ]);
  }
});

test("跨多项后只退一格，保留越过中间项的净调序及异端独立改动", () => {
  const rank = (id, target) => ({ kind: "priority", id, target });
  for (const grouped of [false, true]) {
    const d = data("a", "b", "c", "d", "e");
    d.projects[0].studio = {
      order: ["a", "b", "c", "d", "e"],
      batches: grouped
        ? [
            ["a", "b", "c"],
            ["d", "e"],
          ]
        : [],
      fixed: [],
    };
    const base = { data: d, pid: "p", day: day(1), revision: 1 };
    const remote = structuredClone(base);
    remote.revision++;
    remote.data = moveStudioPriority(remote.data, "p", "d", "e");
    const cross = rank("a", "c"),
      cancel = rank("d", "e");
    for (const actions of [
      [cross, cross, cancel, cancel],
      [cross, cancel, cross, cancel],
      [cancel, cancel, cross, cross],
    ]) {
      const past = [];
      const draft = replay(base, actions, true, past);
      assert.equal(draft.project.studio.order.join(""), "bacde");
      for (const branch of [draft, { ...draft, past }]) {
        const clean = rebaseActions(base, branch);
        const next = replay(remote, clean);
        assert.equal(next.project.studio.order.join(""), "baced");
        assert.deepEqual(
          next.actions.map((a) => a.id),
          ["a", "a"],
        );
        assert.deepEqual(
          replay(remote, next.actions, true).project,
          next.project,
        );
      }
    }
  }
});

test("三次拖动借用中间目标再复位，批内和批外都保留独立的远端顺序", () => {
  for (const grouped of [true, false]) {
    const d = data(..."abcxde");
    d.projects[0].studio = {
      order: [..."abcxde"],
      batches: grouped ? [[..."abcxde"]] : [],
      fixed: [],
    };
    const base = { data: d, pid: "p", day: day(1), revision: 1 };
    const rank = (id, target) => ({ kind: "priority", id, target });
    const draft = replay(
      base,
      [
        rank("a", "b"),
        rank("d", "e"),
        rank("x", "a"),
        rank("d", "e"),
        rank("a", "b"),
      ],
      true,
    );
    assert.equal(draft.project.studio.order.join(""), "abxcde");
    const remote = {
      ...base,
      revision: 2,
      data: moveStudioPriority(d, "p", "d", "e"),
    };
    const next = replay(remote, rebaseActions(base, draft));
    assert.equal(next.project.studio.order.join(""), "abxced");
    assert.equal(next.actions.length, 3);
  }
});

test("调序来自反向拖动或已解除的依赖，均不得复活另一组已抵消的调序", () => {
  const d = data("a", "b", "c", "d", "e");
  d.projects[0].studio = { order: [..."abcde"], batches: [], fixed: [] };
  const base = { data: d, pid: "p", day: day(1), revision: 1 };
  const remote = structuredClone(base);
  remote.revision++;
  remote.data.projects[0].studio.order = [..."abced"];
  const cancel = { kind: "priority", id: "d", target: "e" };
  for (const [first, second] of [
    [
      { kind: "priority", id: "a", target: "c" },
      { kind: "priority", id: "c", target: "a" },
    ],
    [
      { kind: "link", id: "b", target: "a" },
      { kind: "unlink", id: "b", target: "a" },
    ],
  ]) {
    const draft = replay(base, [cancel, first, cancel, second], true);
    const next = replay(remote, rebaseActions(base, draft));
    assert.equal(next.project.studio.order.join(""), "baced");
    assert.deepEqual(next.project.features[0].tasks, tasks(d));
    if (first.kind === "link")
      assert.deepEqual(
        next.linkReview.map((c) => c.step),
        [2, 2],
      );
  }
});

test("连线调序后解除或保留依赖，重算不能因新版本已满足前置而丢失原调序", () => {
  const d = data(..."abcde");
  d.projects[0].studio = { order: [..."abcde"], batches: [], fixed: [] };
  const base = { data: d, pid: "p", day: day(1), revision: 1 };
  const remote = structuredClone(base);
  remote.revision++;
  layout(remote.data).order = [..."cabde"];
  const link = { kind: "link", id: "c", target: "a" };
  const cancel = { kind: "priority", id: "d", target: "e" };
  for (const tail of [[], [{ ...link, kind: "unlink" }]]) {
    const draft = replay(base, [cancel, cancel, link, ...tail], true);
    assert.equal(draft.project.studio.order.join(""), "bcade");
    const steps = rebaseActions(base, draft);
    assert.throws(
      () => replay(remote, steps),
      /第 3 步未完成。.*「a」.*「b」.*冲突/,
    );
    assert.equal(layout(remote.data).order.join(""), "cabde");
    assert.equal(draft.project.studio.order.join(""), "bcade");
    const compatible = structuredClone(remote);
    layout(compatible.data).order = [..."bcaed"];
    assert.equal(
      replay(compatible, steps).project.studio.order.join(""),
      "bcaed",
    );
  }
});

test("另一条连线使两项一起前移，调序确认不能掩盖两者之间丢失的顺序", () => {
  const d = data(..."abcde");
  d.projects[0].studio = { order: [..."abcde"], batches: [], fixed: [] };
  const base = { data: d, pid: "p", day: day(1), revision: 1 };
  const remote = structuredClone(base);
  remote.revision++;
  layout(remote.data).order = [..."cabde"];
  const temporary = (id, target) =>
    ["link", "unlink"].map((kind) => ({ kind, id, target }));
  const local = replay(
    base,
    [...temporary("c", "a"), ...temporary("d", "c")],
    true,
  );
  assert.equal(local.project.studio.order.join(""), "badce");
  const steps = rebaseActions(base, local);
  assert.throws(
    () => replay(remote, steps),
    /第 1 步未完成。.*「a」.*「b」.*冲突/,
  );
});

test("跨批次调序冲突命中非把手成员时仍标出原操作步号", () => {
  const d = data(..."abcde");
  d.projects[0].studio = {
    order: [..."abcde"],
    batches: [[..."ab"], [..."cd"]],
    fixed: [],
  };
  const base = { data: d, pid: "p", day: day(1), revision: 1 };
  const remote = structuredClone(base);
  remote.revision++;
  layout(remote.data).order = [..."abecd"];
  const draft = replay(
    base,
    [{ kind: "priority", id: "a", target: "c" }],
    true,
  );
  assert.equal(draft.project.studio.order.join(""), "cdabe");
  const steps = rebaseActions(base, draft);
  assert.throws(
    () => replay(remote, steps),
    /第 1 步未完成。.*「b」.*「e」.*冲突/,
  );
  assert.equal(layout(remote.data).order.join(""), "abecd");
});

test("另一端同时调整两组的内部顺序，追溯整组移动仍指向中间的原操作", () => {
  const d = data(..."abcdefghi");
  d.projects[0].studio = {
    order: [..."abcdefghi"],
    batches: [[..."ab"], [..."cd"]],
    fixed: [],
  };
  const base = { data: d, pid: "p", day: day(1), revision: 1 };
  const remote = structuredClone(base);
  remote.revision++;
  layout(remote.data).order = [..."baedcfghi"];
  const local = replay(
    base,
    [
      { kind: "priority", id: "f", target: "g" },
      { kind: "priority", id: "a", target: "c" },
      { kind: "priority", id: "h", target: "i" },
    ],
    true,
  );
  assert.throws(
    () => replay(remote, rebaseActions(base, local)),
    /第 2 步未完成。.*「b」与「e」.*冲突/,
  );
  assert.equal(layout(remote.data).order.join(""), "baedcfghi");
  assert.equal(local.project.studio.order.join(""), "cdabegfih");
});

test("追溯遗漏和额外调序时，按原稿标出冲突步号且不逐步重扫外部项目", () => {
  const d = data(..."abcdefuvw");
  for (const t of tasks(d)) t.start = "";
  const pairs = [[..."ab"], [..."cd"], [..."ef"]];
  d.projects[0].studio = { order: [..."abcdefuvw"], batches: [], fixed: [] };
  const q = project("q", ["outside"]);
  let reads = 0;
  Object.defineProperty(q.features[0], "predecessors", {
    get() {
      reads++;
      return [];
    },
  });
  d.projects.push(q);
  const base = { data: d, pid: "p", day: day(1), revision: 1 };
  for (const saved of [false, true]) {
    const p = structuredClone(d.projects[0]);
    p.studio.order = [..."abcdefuwv"];
    if (saved) p.studio.batches = pairs;
    const remote = {
      ...base,
      revision: 2,
      data: { ...d, projects: [p, q] },
    };
    for (const target of ["v", "w"]) {
      function conflict(n) {
        const actions = pairs.slice(0, n).flatMap(([a, b]) => [
          { kind: "assign", ids: [a, b], owner: "test" },
          { kind: "priority", id: a, target: b },
          { kind: "assign", ids: [b, a], owner: "dev" },
        ]);
        actions.push({ kind: "priority", id: "u", target });
        const local = replay(base, actions, true);
        local.stepOffset = 2;
        const commands = rebaseActions(base, local);
        reads = 0;
        const peer = target === "v" ? "w" : "v";
        assert.throws(
          () => replay(remote, commands),
          new RegExp(
            `第 ${actions.length + 2} 步未完成。.*「u」与「${peer}」.*冲突`,
          ),
        );
        return reads;
      }
      assert.equal(conflict(3), conflict(0));
    }
    assert.equal(p.studio.order.join(""), "abcdefuwv");
  }
});

test("借用远端已移动的中间目标时，不能逆转他人顺序或扩大本地调整", () => {
  const d = data(..."abcde");
  d.projects[0].studio = { order: [..."abcde"], batches: [], fixed: [] };
  const base = { data: d, pid: "p", day: day(1), revision: 2 };
  const remote = {
    ...base,
    revision: 3,
    data: moveStudioPriority(d, "p", "d", "e"),
  };
  const rank = (id, target) => ({ kind: "priority", id, target });
  for (const commands of [
    [rank("a", "c"), rank("d", "a"), rank("a", "c")],
    [rank("a", "d"), rank("d", "e"), rank("d", "e")],
  ]) {
    const draft = replay(base, commands, true);
    const local = draft.project.studio.order.join("");
    const steps = rebaseActions(base, draft);
    assert.deepEqual(replay(base, steps).project, draft.project);
    assert.throws(() => replay(remote, steps), /第 .* 步未完成.*优先级/);
    assert.equal(draft.project.studio.order.join(""), local);
    assert.equal(layout(remote.data).order.join(""), "abced");
  }
});

test("拆批恢复首项必须保留整组移动步骤，单独抵消的优先级仍可去掉", () => {
  const d = data(..."abcd");
  d.projects[0].studio = {
    order: [..."abcd"],
    batches: [["a", "b"]],
    fixed: [],
  };
  tasks(d)[1].start = day(5);
  const base = { data: d, pid: "p", day: day(1), revision: 1 };
  const remote = {
    ...base,
    revision: 2,
    data: moveStudioPriority(d, "p", "c", "d"),
  };
  const cancel = { kind: "priority", id: "c", target: "d" };
  const draft = replay(
    base,
    [
      { kind: "move", ids: ["a", "b"], start: day(6) },
      cancel,
      { kind: "split", id: "a", mode: "all" },
      { kind: "move", ids: ["a"], start: day(4) },
      cancel,
    ],
    true,
  );
  const steps = rebaseActions(base, draft);
  assert.deepEqual(
    steps.map((c) => c.draftStep),
    [1, 3, 4],
  );
  const next = replay(remote, steps);
  assert.equal(next.project.studio.order.join(""), "abdc");
  assert.deepEqual(
    next.project.features[0].tasks.map((t) => t.start),
    [day(4), day(7), day(4), day(4)],
  );
});

test("拆批后首项移回，不重放其他任务已抵消的余量重排、分人和依赖", () => {
  const d = data(..."abcd");
  d.projects[0].studio = {
    order: [..."abcd"],
    batches: [["a", "b"], ["c"]],
    fixed: [],
  };
  tasks(d)[1].start = day(5);
  tasks(d)[2].owner = "test";
  tasks(d)[3].start = day(12);
  const base = { data: d, pid: "p", day: day(1), revision: 1 };
  const remote = structuredClone(base);
  remote.revision++;
  remote.data.people[1].windows = [{ from: day(4), to: day(4), rate: 0.25 }];
  tasks(remote.data)[3].predecessors = [edge("c")];
  const split = [
    { kind: "move", ids: ["a", "b"], start: day(6) },
    { kind: "split", id: "a", mode: "all" },
    { kind: "move", ids: ["a"], start: day(4) },
  ];
  for (const [first, last] of [
    [8, 4].map((n) => ({
      kind: "move",
      ids: ["c"],
      start: day(n),
      refit: true,
    })),
    ["dev", "test"].map((owner) => ({ kind: "assign", ids: ["c"], owner })),
    ["link", "unlink"].map((kind) => ({ kind, id: "c", target: "d" })),
  ]) {
    const past = [];
    const local = replay(
      base,
      [split[0], first, ...split.slice(1), last],
      true,
      past,
    );
    assert.deepEqual(local.project, replay(base, split, true).project);
    for (const draft of [local, { ...local, past }]) {
      const steps = rebaseActions(base, draft);
      assert.deepEqual(
        steps.map((c) => c.draftStep),
        [1, 3, 4],
      );
      assert.deepEqual(
        replay(remote, steps).project,
        replay(remote, split, true).project,
      );
    }
  }
});

test("临时改派夹着移期，跨项目占用不能让独立任务抵消的余量重排重新生效", () => {
  for (const refit of [false, true]) {
    const d = data("a", "c");
    d.projects[0].studio = {
      order: ["a", "c"],
      batches: [["a"], ["c"]],
      fixed: [],
    };
    tasks(d)[0].start = day(11);
    tasks(d)[1].owner = "test";
    if (refit)
      d.people[1].windows = [{ from: day(12), to: day(12), rate: 0.35 }];
    d.projects.push(project("q", ["extra"]));
    const external = d.projects[1].features[0].tasks[0];
    Object.assign(external, {
      owner: "test",
      start: "",
      days: 0.75,
      rate: 0.75,
    });
    const base = { data: d, pid: "p", day: day(1), revision: 2 };
    const remote = structuredClone(base);
    remote.revision++;
    remote.data.projects[1].features[0].tasks[0].start = day(4);
    const assign = (owner) => ({ kind: "assign", ids: ["a"], owner });
    const move = { kind: "move", ids: ["a"], start: day(12), refit };
    const other = (start) => ({
      kind: "move",
      ids: ["c"],
      start: day(start),
      refit: true,
    });
    const required = [assign("test"), move, assign("dev")];
    for (const commands of [
      [...required, other(8), other(4)],
      [other(8), ...required, other(4)],
      [assign("test"), other(8), move, other(4), assign("dev")],
    ]) {
      const past = [];
      const draft = replay(base, commands, true, past);
      const expected = replay(base, required, true).project;
      assert.deepEqual(draft.project, expected);
      for (const branch of [
        draft,
        { ...draft, past },
        replay(base, JSON.parse(JSON.stringify(draft.actions)), true),
      ]) {
        const steps = rebaseActions(base, branch);
        const next = replay(remote, steps);
        assert.deepEqual(next.project, expected);
        assert.deepEqual(
          next.actions.map((c) => c.kind),
          refit ? ["assign", "move", "assign"] : ["move"],
        );
        assert.deepEqual(replay(remote, next.actions, true).project, expected);
        const conflict = structuredClone(remote);
        tasks(conflict.data)[0].owner = "test";
        assert.throws(() => replay(conflict, steps), /负责人/);
      }
    }
  }
});

test("清除再分人或解除固定后首次落位，重算不牵连已复原的另一项", () => {
  const d = data("a", "c");
  d.projects[0].studio = {
    order: ["a", "c"],
    batches: [["a"], ["c"]],
    fixed: [],
  };
  tasks(d)[0].start = day(11);
  tasks(d)[1].owner = "test";
  const base = { data: d, pid: "p", day: day(1), revision: 2 };
  const remote = structuredClone(base);
  remote.revision++;
  remote.data.people[1].windows = [{ from: day(4), to: day(4), rate: 0 }];
  const fix = {
    kind: "fix",
    id: "a",
    owner: "dev",
    from: day(12),
    to: day(12),
    rate: 1,
  };
  const other = (start) => ({
    kind: "move",
    ids: ["c"],
    start: day(start),
    refit: true,
  });
  for (const prefix of [[], [fix]]) {
    const needed = [
      ...prefix,
      { kind: "release", ids: ["a"] },
      { kind: "assign", ids: ["a"], owner: "dev" },
      { kind: "move", ids: ["a"], start: day(12) },
    ];
    const local = replay(base, [other(8), ...needed, other(4)], true);
    const clean = rebaseActions(base, local);
    assert.deepEqual(
      replay(remote, clean).project,
      replay(remote, needed, true).project,
    );
    assert.equal(clean.at(-1).intent.scheduled, false);
  }
});

test("拆批后恢复原排期的任务遇到新占用，无法独立去除重排时应提示核对", () => {
  const d = data("a", "b");
  d.projects[0].studio = {
    order: ["a", "b"],
    batches: [["a", "b"]],
    fixed: [],
  };
  tasks(d)[1].start = day(5);
  const base = { data: d, pid: "p", day: day(1), revision: 2 };
  const draft = replay(
    base,
    [
      { kind: "move", ids: ["a", "b"], start: day(8), refit: true },
      { kind: "split", id: "a", mode: "all" },
      { kind: "move", ids: ["a"], start: day(4), refit: true },
    ],
    true,
  );
  const remote = structuredClone(base);
  remote.revision++;
  remote.data.people[0].windows = [{ from: day(4), to: day(4), rate: 0.25 }];
  const clean = rebaseActions(base, draft);
  assert.throws(() => replay(remote, clean), /第 3 步.*「a」.*投入/);
  assert.deepEqual(tasks(remote.data)[0], task("a"));
  remote.data.people[0].windows = [{ from: day(11), to: day(11), rate: 0.25 }];
  const next = replay(remote, clean);
  assert.deepEqual(next.project.features[0].tasks[0], task("a"));
  assert.deepEqual(next.project.features[0].tasks[1].profile, [0.25]);
});

test("编辑已有固定投入时接受调休推导的总量，仍核对原人选、区间、日投入和曲线", () => {
  const d = data("a");
  d.projects[0].to = "2027-02-26";
  const fixed = { id: "a", from: day(29), to: day(31), rate: 0.4 };
  d.projects[0].studio = { order: ["a"], fixed: [fixed], batches: [] };
  Object.assign(tasks(d)[0], {
    start: fixed.from,
    rate: fixed.rate,
    days: 0.4,
  });
  const base = { data: d, pid: "p", day: day(1), revision: 1 };
  const newer = structuredClone(base);
  newer.revision++;
  newer.data.calendar[day(30)] = true;
  refreshStudioCalendar(d, newer.data);
  assert.equal(tasks(newer.data)[0].days, 0.8);
  const release = { kind: "release", ids: ["a"] };
  const assign = { kind: "assign", ids: ["a"], owner: "test" };
  for (const [patch, total] of [
    [{ to: "2027-02-01" }, 1.2],
    [{ rate: 0.39 }, 0.78],
    [{ owner: "test" }, 0.8],
  ]) {
    const cmd = { kind: "fix", owner: "dev", ...fixed, ...patch };
    for (const prefix of [[], [release], [release, assign]]) {
      const commands = [...prefix, cmd];
      const draft = replay(base, commands, true);
      const steps = rebaseActions(base, draft);
      const merged = replay(newer, steps);
      const [a] = merged.project.features[0].tasks;
      assert.equal(a.days, total);
      assert.equal(a.owner, cmd.owner);
      assert.equal(a.rate, cmd.rate);
      assert.equal(merged.project.studio.fixed[0].to, cmd.to);
      const reverse = replay(newer, commands, true);
      const restored = replay(
        { ...base, revision: 3 },
        rebaseActions(newer, reverse),
      );
      assert.deepEqual(restored.project, draft.project);
      for (const mutate of [
        (task) => (task.owner = "test"),
        (task) => (task.days = 0.81),
        (task) => (task.profile = [0.1]),
        (_, period) => (period.to = day(30)),
        (task, period) => {
          task.rate = period.rate = 0.3;
          task.days = 0.6;
        },
      ]) {
        const changed = structuredClone(newer);
        mutate(tasks(changed.data)[0], layout(changed.data).fixed[0]);
        assert.throws(() => replay(changed, steps), /第 1 步.*固定投入/);
      }
      const removed = structuredClone(newer);
      layout(removed.data).fixed = [];
      assert.throws(() => replay(removed, steps), /第 1 步.*固定投入/);
    }
  }
  for (const commands of [[release], [release, assign]]) {
    const cleared = replay(base, commands, true);
    assert.throws(
      () => replay(newer, rebaseActions(base, cleared)),
      /退回待分配.*工作量/,
    );
  }
});

test("固定投入退回待分配后不随旧区间调休，仍固定的任务按新日历计算", () => {
  const fri = day(29),
    sat = day(30),
    mon = "2027-02-01";
  const fix = {
    kind: "fix",
    id: "a",
    from: fri,
    to: mon,
    rate: 0.2,
    owner: "dev",
  };
  const release = { kind: "release", ids: ["a"] };
  const assign = { kind: "assign", ids: ["a"], owner: "test" };
  const move = { kind: "move", ids: ["a"], start: "2027-02-08" };
  for (const days of [0.4, 1]) {
    const d = data("a");
    Object.assign(tasks(d)[0], { start: "", days, rate: 0.2 });
    d.projects[0].to = "2027-02-26";
    d.projects[0].studio = { order: ["a"], fixed: [], batches: [] };
    const base = { data: d, pid: "p", day: day(1), revision: 1 };
    const fixed = replay(base, [fix], true);
    for (const [date, working, total] of [
      [sat, true, 0.6],
      [mon, false, 0.2],
      [day(23), true, 0.4],
    ]) {
      const remote = structuredClone(base);
      remote.revision++;
      remote.data.calendar[date] = working;
      const live = replay(remote, rebaseActions(base, fixed));
      assert.equal(live.project.features[0].tasks[0].days, total);
      for (const tail of [[], [assign], [assign, move]]) {
        const cleared = replay(base, [fix, release, ...tail], true);
        const steps = rebaseActions(base, cleared);
        if (days !== 0.4 && total !== 0.4) {
          assert.throws(() => replay(remote, steps), /第 2 步.*工作量/);
        } else {
          const next = replay(remote, steps);
          assert.deepEqual(next.project, cleared.project);
          assert.equal(next.project.features[0].tasks[0].days, 0.4);
        }
      }
    }
  }
});

test("取消落位后只重分 A，重算不把外项目占用生成的曲线写到待排项", () => {
  const d = data("a", "b");
  const ids = ["a", "b"];
  for (const t of tasks(d)) t.start = "";
  d.projects[0].studio = { order: ids, batches: [ids], fixed: [] };
  const base = { data: d, pid: "p", day: day(1), revision: 2 };
  const place = { kind: "move", ids, start: day(4) };
  const release = { kind: "release", ids };
  const assign = { kind: "assign", ids: ["a"], owner: "dev" };
  const draft = replay(base, [place, release, assign], true);
  const latest = structuredClone(base);
  latest.revision++;
  const other = project("q", ["x"]);
  const x = other.features[0].tasks[0];
  x.days = x.rate = 0.35;
  latest.data.projects.push(other);
  const commands = rebaseActions(base, draft);
  const next = replay(latest, commands);
  assert.deepEqual(next.project, draft.project);
  assert.deepEqual(
    commands.map((c) => c.draftStep),
    [2, 3],
  );
  tasks(latest.data)[0].profile = [0.4];
  assert.deepEqual(
    replay(latest, commands).project.features[0].tasks[0].profile,
    [0.4],
  );
  tasks(latest.data)[0].start = day(11);
  assert.throws(() => replay(latest, commands), /第 2 步.*日期/);

  // The reverse case must not drop an existing curve when capacity frees up.
  d.projects.push(other);
  for (const t of tasks(d)) t.profile = [0.65];
  const profiled = replay(base, [place, release, assign], true);
  const free = structuredClone(base);
  free.revision++;
  free.data.projects[1].features[0].tasks[0].start = "";
  const result = replay(free, rebaseActions(base, profiled));
  assert.deepEqual(result.project, profiled.project);
  for (const t of result.project.features[0].tasks)
    assert.deepEqual(t.profile, [0.65]);
});

test("拆批后只清除部分日期，重算不能给待排项增加或替换逐日曲线", () => {
  const d = data("a", "b");
  const ids = ["a", "b"];
  for (const t of tasks(d)) t.start = "";
  d.projects[0].studio = { order: ids, batches: [ids], fixed: [] };
  const other = project("q", ["x"]);
  const x = other.features[0].tasks[0];
  x.days = x.rate = 0.35;
  d.projects.push(other);
  for (const start of ["", day(4)]) {
    x.start = start;
    const base = { data: d, pid: "p", day: day(1), revision: 2 };
    const draft = replay(
      base,
      [
        { kind: "move", ids, start: day(4) },
        { kind: "split", id: "a", mode: "all" },
        { kind: "release", ids: ["a"] },
      ],
      true,
    );
    const commands = rebaseActions(base, draft);
    const latest = structuredClone(base);
    latest.revision++;
    latest.data.projects[1].name = "改名";
    assert.deepEqual(replay(latest, commands).project, draft.project);
    latest.data.projects[1].features[0].tasks[0].start = start ? "" : day(4);
    assert.throws(() => replay(latest, commands), /第 1 步.*「a」.*投入/);
  }
});

test("整批清除后重排只改了 B，跨项目占用不能在重算时改写已还原的 A", () => {
  const d = data("a", "b");
  const ids = ["a", "b"];
  d.projects[0].studio = { order: ids, batches: [ids], fixed: [] };
  tasks(d)[1].start = day(7);
  const base = { data: d, pid: "p", day: day(1), revision: 2 };
  for (const split of [false, true]) {
    const rebook = (owner) =>
      replay(
        base,
        [
          { kind: "release", ids },
          { kind: "assign", ids, owner },
          { kind: "move", ids, start: day(4) },
          ...(split ? [{ kind: "split", id: "b", mode: "all" }] : []),
        ],
        true,
      );
    const draft = rebook("dev");
    const commands = rebaseActions(base, draft);
    const latest = structuredClone(base);
    latest.revision++;
    const other = project("q", ["x"]);
    latest.data.projects.push(other);
    const x = other.features[0].tasks[0];
    for (const amount of [0.35, 1]) {
      x.rate = x.days = amount;
      assert.throws(() => replay(latest, commands), /第 3 步.*「a」.*原排期/);
      assert.deepEqual(tasks(latest.data), tasks(d));
    }
    x.start = day(5);
    const next = replay(latest, commands).project.features[0].tasks;
    assert.deepEqual(next[0], task("a"));
    assert.equal(next[1].start, day(6));
    x.start = day(4);
    x.owner = "test";
    const reassigned = replay(latest, rebaseActions(base, rebook("test")));
    assert.equal(reassigned.project.features[0].tasks[0].start, day(5));
  }
});

test("改派后按新负责人的余量排回原日，与直接落位采用相同的重算规则", () => {
  const d = data("a", "b");
  const ids = ["a", "b"];
  d.projects[0].studio = { order: ids, batches: [ids], fixed: [] };
  tasks(d)[1].start = day(7);
  const base = { data: d, pid: "p", day: day(1), revision: 2 };
  const latest = structuredClone(base);
  latest.revision++;
  const other = project("q", ["x"]);
  latest.data.projects.push(other);
  const x = other.features[0].tasks[0];
  x.owner = "test";
  for (const amount of [0.35, 1]) {
    x.days = x.rate = amount;
    const results = [false, true].map((viaLaterDay) => {
      const draft = replay(
        base,
        [
          { kind: "release", ids },
          { kind: "assign", ids, owner: "test" },
          ...(viaLaterDay ? [{ kind: "move", ids, start: day(11) }] : []),
          { kind: "move", ids, start: day(4), refit: viaLaterDay },
        ],
        true,
      );
      return replay(latest, rebaseActions(base, draft)).project;
    });
    assert.deepEqual(results[0], results[1]);
    const [a] = results[1].features[0].tasks;
    assert.equal(a.owner, "test");
    assert.equal(a.start, amount === 1 ? day(5) : day(4));
    assert.deepEqual(a.profile, amount === 1 ? undefined : [0.65]);
  }
});

test("临时改派再换回原负责人，不能因临时人选被占用而改变已还原的排期", () => {
  const d = data("a", "b");
  const ids = ["b", "a"];
  Object.assign(tasks(d)[0], { days: 0.4, rate: 0.4 });
  Object.assign(tasks(d)[1], { days: 0.6, rate: 0.6 });
  d.projects[0].studio = { order: ids, batches: [ids], fixed: [] };
  tasks(d)[1].start = day(7);
  const base = { data: d, pid: "p", day: day(1), revision: 2 };
  for (const release of [true, false]) {
    for (const extra of [false, true]) {
      const draft = replay(
        base,
        [
          ...(release ? [{ kind: "release", ids }] : []),
          { kind: "assign", ids, owner: "test" },
          ...(extra ? [{ kind: "move", ids, start: day(11) }] : []),
          { kind: "move", ids, start: day(4), refit: !release || extra },
          { kind: "assign", ids, owner: "dev" },
        ],
        true,
      );
      const commands = rebaseActions(base, draft);
      const latest = structuredClone(base);
      latest.revision++;
      const other = project("q", ["x"]);
      latest.data.projects.push(other);
      const x = other.features[0].tasks[0];
      x.owner = "test";
      for (const amount of [0.35, 0.6]) {
        x.rate = x.days = amount;
        assert.throws(() => replay(latest, commands), /「a」已恢复原排期/);
      }
      x.start = day(12);
      assert.deepEqual(replay(latest, commands).project, draft.project);
    }
  }
});

test("跨批次平移后 B 已回原日，调休日历不能让 B 再次移期", () => {
  const d = data("a", "b", "c");
  d.projects[0].studio = {
    order: ["a", "b", "c"],
    batches: [["a", "b"], ["c"]],
    fixed: [],
  };
  for (const t of tasks(d)) {
    t.start = t.id === "b" ? day(11) : day(8);
    t.days = t.rate = 0.4;
  }
  const base = { data: d, pid: "p", day: day(1), revision: 2 };
  const draft = replay(
    base,
    [
      { kind: "move", ids: ["a", "b"], start: day(12) },
      { kind: "split", id: "a", mode: "all" },
      { kind: "merge", id: "c", target: "b" },
      { kind: "move", ids: ["b", "c"], start: day(6) },
    ],
    true,
  );
  const dates = (result) =>
    result.project.features[0].tasks.map((t) => t.start);
  const intended = [day(12), day(11), day(6)];
  assert.deepEqual(dates(draft), intended);
  const commands = rebaseActions(base, draft);
  const latest = structuredClone(base);
  latest.revision++;
  latest.data.projects[0].name = "项目改名";
  assert.deepEqual(dates(replay(latest, commands)), intended);
  latest.data.calendar[day(14)] = false;
  assert.deepEqual(dates(replay(latest, commands)), intended);
  latest.data.calendar[day(7)] = false;
  assert.throws(() => replay(latest, commands), /第 4 步.*「b」.*日历/);
  assert.deepEqual(dates(draft), intended);
  assert.deepEqual(tasks(latest.data), tasks(d));
});

test("尾部调序抵消可核对同一前缀的撤销快照，过期或无快照时仍核对整份结果", () => {
  const d = data("a", "b", "c", "d");
  d.projects[0].studio = {
    order: ["a", "b", "c", "d"],
    batches: [],
    fixed: [],
  };
  const base = { data: d, pid: "p", day: day(1), revision: 1 };
  const past = [];
  const swap = { kind: "priority", id: "c", target: "d" };
  const draft = replay(
    base,
    [{ kind: "priority", id: "a", target: "b" }, swap, swap],
    true,
    past,
  );
  const expected = rebaseActions(base, draft);
  assert.equal(expected.length, 1);
  assert.deepEqual(rebaseActions(base, { ...draft, past }), expected);
  assert.deepEqual(
    rebaseActions(base, { ...draft, past: structuredClone(past) }),
    expected,
  );
  const different = structuredClone(draft.project);
  different.features[0].tasks[0].days += 1;
  assert.equal(
    rebaseActions(base, { ...draft, project: different, past }).length,
    3,
  );
});

test("固定投入键顺序不同不算修改，数值或日期变化仍有差异", () => {
  const d = data("a", "b");
  const original = d.projects[0];
  original.studio = {
    order: ["a", "b"],
    batches: [],
    fixed: [{ id: "a", from: day(4), to: day(4), rate: 1 }],
  };
  const next = markStudioFixed(d, "p", "a", {
    from: day(4),
    to: day(4),
    rate: 1,
  }).projects[0];
  assert.deepEqual(next, original);
  assert.equal(projectSignature(next), projectSignature(original));
  next.studio.fixed[0].rate = 0.9;
  assert.notEqual(projectSignature(next), projectSignature(original));
});

test("跨端调休使平移失效时，空操作不占用撤销历史，保留实际落位与原始开工日", () => {
  const ids = Array.from({ length: 31 }, (_, i) => "a" + i);
  for (const scoped of [false, true]) {
    const d = data("c", ...ids);
    tasks(d)[0].start = "";
    if (scoped) {
      const other = project("q", ["external"]);
      other.features[0].tasks[0].owner = "test";
      d.projects.push(other);
    }
    const base = { data: d, pid: "p", day: day(1), revision: 1 };
    const move = (id) => ({ kind: "move", ids: [id], start: day(5) });
    const place = { ...move("c"), start: day(7) };
    const latest = structuredClone(base);
    latest.revision++;
    latest.data.calendar[day(4)] = false;
    for (const commands of [
      ids.map(move),
      [place, ...ids.map(move)],
      [...ids.map(move), place],
    ]) {
      const original = replay(base, commands, true);
      const actions = rebaseActions(base, original);
      const past = [];
      const { draft, steps } = replayWithSteps(latest, actions, false, past);
      const index = commands.indexOf(place);
      assert.deepEqual(steps, index < 0 ? [] : [index + 1]);
      assert.equal(draft.actions.length, steps.length);
      assert.equal(past.length, steps.length);
      if (past.length)
        assert.deepEqual(past[0].project, latest.data.projects[0]);
      assert.equal(draft.project.features[0].tasks[1].start, day(4));
      assert.equal(replay(base, actions).actions.length, commands.length);
    }
  }
});

test("外项目占用变化后，按余量重排未改变原日期和曲线时不占撤销步骤", () => {
  for (const original of [undefined, [0.55]]) {
    const d = data("a");
    if (original) tasks(d)[0].profile = original;
    const other = project("q", ["external"]);
    const occupied = other.features[0].tasks[0];
    occupied.days = occupied.rate = 0.25;
    d.projects.push(other);
    const base = { data: d, pid: "p", day: day(1), revision: 1 };
    const local = replay(
      base,
      [{ kind: "move", ids: ["a"], start: day(4), refit: true }],
      true,
    );
    assert.deepEqual(local.project.features[0].tasks[0].profile, [0.75]);
    const commands = rebaseActions(base, local);
    const latest = structuredClone(base);
    latest.revision++;
    const updated = latest.data.projects[1].features[0].tasks[0];
    if (original) updated.days = updated.rate = 0.45;
    else updated.start = day(11);
    const past = [];
    const result = replayWithSteps(latest, commands, false, past);
    assert.deepEqual(result.steps, []);
    assert.deepEqual(past, []);
    assert.deepEqual(result.draft.project, latest.data.projects[0]);
    assert.equal(replay(base, commands).actions.length, 1);
  }
});

test("同版恢复仅重建最近三十步，撤销前的项目和命令来自同一时点", () => {
  const base = { data: data("a", "b"), pid: "p", day: day(1), revision: 1 };
  const past = [];
  const actions = Array.from({ length: 35 }, () => ({
    kind: "priority",
    id: "a",
    target: "b",
  }));
  const restored = replay(base, actions, true, past);
  assert.equal(past.length, 30);
  assert.equal(past[0].actions.length, 5);
  assert.deepEqual(past[0].project.studio.order, ["b", "a"]);
  assert.deepEqual(past.at(-1).project.studio.order, ["a", "b"]);
  assert.deepEqual(restored.project.studio.order, ["b", "a"]);
});

test("只有整批指派结果完全相同时才跳过，保留后续调序", () => {
  const base = {
    data: data("a", "b", "c", "d"),
    pid: "p",
    day: day(1),
    revision: 1,
  };
  for (const t of tasks(base.data)) {
    t.start = "";
    t.owner = "";
  }
  const assign = { kind: "assign", ids: ["a", "b"], owner: "dev" };
  const draft = replay(
    base,
    [assign, { kind: "priority", id: "c", target: "d" }],
    true,
  );
  const latest = {
    ...base,
    revision: 2,
    data: run(base.data, "p", day(1), assign),
  };
  const merged = replay(latest, draft.actions);
  assert.deepEqual(
    merged.actions.map((a) => a.kind),
    ["priority"],
  );
  assert.deepEqual(merged.project.studio.order, ["a", "b", "d", "c"]);
  for (const mutate of [
    (d) => (tasks(d)[0].owner = "test"),
    (d) => (tasks(d)[0].start = day(2)),
    (d) => (tasks(d)[0].rate = 0.5),
    (d) => (tasks(d)[0].days = 2),
    (d) => (tasks(d)[0].profile = [0.3]),
    (d) => (layout(d).batches = [["a"], ["b"]]),
  ]) {
    const other = structuredClone(latest);
    mutate(other.data);
    assert.throws(() => replay(other, draft.actions), /第 1 步/);
  }
});

test("未排后项的风险标明已知的前置约束，不误报前置日期缺失", () => {
  const d = data("a", "b");
  tasks(d)[1].start = "";
  tasks(d)[1].predecessors = [edge("a")];
  const notes = () =>
    makeStudio(d, d.projects[0], day(1)).issues.get("b").join("");
  assert.match(notes(), /本项未排期.*最早开工 2027-01-05/);
  tasks(d)[0].start = "";
  assert.match(notes(), /前置「a」日期未定/);
});

test("依赖起点按首次正投入定位，多条入线限定在同一日期列内", () => {
  const d = data("a", "b");
  const [a, b] = tasks(d);
  a.profile = [0, 1];
  b.start = day(5);
  b.predecessors = [{ id: "a", type: "SS", lag: 0 }];
  const ctx = makeStudio(d, d.projects[0], day(1));
  assert.equal(ctx.edges[0].from, day(5));
  assert.equal(ctx.edges[0].to, day(5));
  b.predecessors = [{ id: "a", type: "FF", lag: 0 }];
  b.days = 4;
  const finish = makeStudio(d, d.projects[0], day(1));
  assert.equal(finish.edges[0].to, day(8));
});

test("跨项目只共享少数成员时，试排精简负荷但不漏掉共享成员和公共投入", () => {
  const d = data("a", "b");
  const bg = project(
    "bg",
    Array.from({ length: 250 }, (_, i) => "bg-" + i),
  );
  d.projects.push(bg);
  const rows = bg.features[0].tasks;
  for (const row of rows) row.owner = "test";
  rows[0].owner = "dev";
  rows[0].predecessors = [edge("bg-1")];
  bg.overheads = [
    {
      id: "support",
      name: "支持",
      scope: "project",
      mode: "rate",
      rate: 0.25,
      owner: "dev",
    },
  ];
  tasks(d)[0].start = "";
  const source = structuredClone(d);
  const scope = studioScope(d, "p");
  const partial = makeStudio(scope, scope.projects[0], day(1));
  const full = makeStudio(d, d.projects[0], day(1));
  assert.ok(partial.model.items.size < 10);
  assert.deepEqual(partial.issues, full.issues);
  const next = run(d, "p", day(1), { kind: "move", ids: ["a"], start: day(4) });
  assert.equal(tasks(next)[0].start, day(5));
  assert.equal(tasks(next)[0].profile[0], 0.75);
  assert.equal(next.projects[1], bg);
  assert.deepEqual(d, source);
  bg.features[0].predecessors = [edge("a")];
  assert.equal(studioScope(d, "p").projects[1], bg);
});

test("调序及撤销仅重算关联项目，但选人、固定投入与同名标签仍覆盖全组", () => {
  const d = data("a", "b");
  const p = d.projects[0];
  const bg = project("bg", ["x"]);
  bg.name = p.name;
  bg.features[0].name = p.features[0].name;
  Object.assign(bg.features[0].tasks[0], { name: "a", owner: "test" });
  d.projects.push(bg);
  const view = createStudioBoard(d, p, day(1));
  const reordered = moveStudioPriority(d, "p", "a", "b").projects[0];
  for (const next of [p, reordered, p]) {
    const board = view(next);
    assert.equal(board.data.projects[1], bg);
    assert.equal(board.model.items.has("x"), false);
    assert.match(board.dependencyPath("a"), /（a）/);
    const full = board.candidateModel();
    assert.equal(full.cells.get("test/" + day(4)).used, 1);
    assert.equal(board.candidateModel(), full);
    assert.deepEqual(board.issues, makeStudio(board.data, next, day(1)).issues);
  }
  const newOwner = structuredClone(p);
  newOwner.features[0].tasks[0].owner = "test";
  assert.match(view(newOwner).issues.get("a").join(""), /超出/);
});

test("沉浸排期同名任务使用层级路径，同路径追加编号", () => {
  const d = data("a", "b", "c");
  for (const t of tasks(d)) t.name = "开发";
  d.projects[0].rootTasks = [tasks(d).pop()];
  const ctx = makeStudio(d, d.projects[0], day(1));
  assert.equal(ctx.label("a"), "p组 / 开发 · 编号 a");
  assert.equal(ctx.label("b"), "p组 / 开发 · 编号 b");
  assert.equal(ctx.label("c"), "开发");
});

test("任务原名与自动编号相同时，预览、版本和循环依赖均能区分", () => {
  const d = data("a", "b", "c");
  const p = d.projects[0];
  const [a, b, c] = tasks(d);
  p.rootTasks = [a, b, c];
  p.features = [];
  a.name = c.name = "交付";
  b.name = "交付 · 编号 a";
  b.predecessors = [edge("a")];
  const ctx = makeStudio(d, p, day(1));
  const labels = workLabels(d);
  for (const compact of [false, true]) {
    assert.equal(ctx.label("a", compact), "交付 · 编号 a");
    assert.equal(ctx.label("b", compact), "「交付 · 编号 a」 · 编号 b");
  }
  assert.notEqual(labels.get("a").path, labels.get("b").path);
  assert.equal(labels.get("b").name, ctx.label("b", true));
  assert.throws(() => linkStudioTasks(d, "p", "b", "a"), /循环依赖.*编号 b/);
  assert.equal(b.name, "交付 · 编号 a");
});

test("任务原名恰好等于另一项的上级路径时，短名称补全所属路径", () => {
  const d = data("a", "b", "c");
  const p = d.projects[0];
  const [a, b, c] = tasks(d);
  a.name = c.name = "交付";
  b.name = "平台 / 交付";
  p.features = [
    { id: "left", name: "平台", color: 0, tasks: [a] },
    { id: "right", name: "组件", color: 1, tasks: [b, c] },
  ];
  const ctx = makeStudio(d, p, day(1));
  assert.equal(ctx.label("a", true), "平台 / 交付");
  assert.equal(ctx.label("b", true), "组件 / 平台 / 交付");
  assert.equal(ctx.label("c", true), "组件 / 交付");
  b.name = "p / 平台 / 交付";
  const labels = workLabels(d);
  assert.equal(labels.get("b").repeated, true);
  assert.equal(labels.get("b").path, "p / 组件 / p / 平台 / 交付");
});

test("折叠批次按所有成员统计人日和覆盖日期，不依赖列表顺序", () => {
  const d = data("a", "b", "c");
  const [a, b, c] = tasks(d);
  a.start = day(5);
  b.start = day(4);
  b.days = 3.1;
  c.start = day(5);
  c.days = 0.2;
  const summary = () =>
    makeStudio(d, d.projects[0], day(1)).batchSummary(["a", "b", "c"]);
  assert.deepEqual(summary(), { start: day(4), end: day(7), days: 4.3 });
  for (const t of tasks(d)) t.start = "";
  assert.deepEqual(summary(), { start: "", end: "", days: 4.3 });
});

test("跨项目同名依赖沿用完整项目路径，重名重路径补编号", () => {
  const d = data("a");
  const other = project("other", ["x", "y"]);
  d.projects.push(other);
  for (const t of other.features[0].tasks) t.name = "开发";
  tasks(d)[0].predecessors = [edge("x"), edge("y")];
  const ctx = makeStudio(d, d.projects[0], day(1));
  assert.equal(ctx.dependencyPath("x"), "other / other组 / 开发（x）");
  assert.equal(ctx.dependencyPath("y"), "other / other组 / 开发（y）");
  assert.ok(
    ctx.issues.get("a").some((s) => s.includes(ctx.dependencyPath("x"))),
  );
});

test("跳过独立的跨项目子图，保留共享负荷和当前项目的双向间接依赖", () => {
  const d = data("a");
  const extra = ["x", "y", "z", "k"].map((id) =>
    project("project-" + id, [id]),
  );
  d.projects.push(...extra);
  const [x, y, z, k] = extra.map((p) => p.features[0].tasks[0]);
  x.owner = y.owner = z.owner = k.owner = "";
  x.predecessors = [edge("y")];
  z.predecessors = [edge("x")];
  k.predecessors = [edge("z")];
  assert.deepEqual(studioScope(d, "p").projects, [d.projects[0]]);
  z.owner = "dev";
  const scope = studioScope(d, "p");
  assert.equal(scope.projects.length, 2);
  assert.deepEqual(
    makeStudio(scope, scope.projects[0], day(1)).issues,
    makeStudio(d, d.projects[0], day(1)).issues,
  );
  tasks(d)[0].predecessors = [edge("x")];
  assert.equal(studioScope(d, "p"), d);
});

test("跨端调序后重算分人，不能把分开的批次合并，也不能拆散原批次", () => {
  const base = { data: data(..."abcd"), pid: "p", day: day(1), revision: 1 };
  for (const t of tasks(base.data)) Object.assign(t, { owner: "", start: "" });
  base.data.projects[0].studio = normalizeStudio(
    base.data,
    base.data.projects[0],
  );
  const reassign = (ids, order) => {
    const draft = replay(base, [{ kind: "assign", ids, owner: "dev" }], true);
    const latest = structuredClone(base);
    latest.revision++;
    layout(latest.data).order = [...order];
    const before = structuredClone(latest);
    try {
      const project = replay(latest, rebaseActions(base, draft)).project;
      assert.deepEqual(project.studio.order, [...order]);
      assert.deepEqual(
        project.features[0].tasks,
        tasks(latest.data).map((t) =>
          ids.includes(t.id) ? { ...t, owner: "dev" } : t,
        ),
      );
      return project.studio.batches;
    } finally {
      assert.deepEqual(latest, before);
    }
  };
  assert.throws(() => reassign(["a", "c"], "acbd"), /第 1 步.*批次/);
  assert.throws(() => reassign(["a", "b"], "acbd"), /第 1 步.*批次/);
  assert.deepEqual(reassign(["a", "c"], "adcb"), []);
  assert.deepEqual(reassign(["a", "c"], "cbad"), []);
  tasks(base.data)[2].start = day(25);
  assert.deepEqual(reassign(["a", "c"], "acbd"), []);
});

test("另一端完成同一分人，批内或批间顺序变化均保留远端顺序和后续草稿", () => {
  const base = { data: data(..."abcdef"), pid: "p", day: day(1), revision: 1 };
  for (const t of tasks(base.data)) Object.assign(t, { owner: "", start: "" });
  base.data.projects[0].studio = normalizeStudio(
    base.data,
    base.data.projects[0],
  );
  const assign = { kind: "assign", ids: ["a", "b", "d"], owner: "dev" };
  const draft = replay(
    base,
    [assign, { kind: "priority", id: "e", target: "f" }],
    true,
  );
  for (const order of ["abcd", "bacd", "dcab", "dcba", "adbc"]) {
    const latest = structuredClone(base);
    latest.revision++;
    layout(latest.data).order = [...order, "e", "f"];
    latest.data = run(latest.data, "p", day(1), assign);
    const merge = () => replay(latest, rebaseActions(base, draft));
    if (order === "adbc") assert.throws(merge, /第 1 步/);
    else {
      const merged = merge();
      assert.deepEqual(merged.project.studio.order, [...order, "f", "e"]);
      assert.deepEqual(
        merged.actions.map((a) => a.kind),
        ["priority"],
      );
    }
  }
});

test("同批调序后移出、独立或固定一项时，核对余下各段的成员", () => {
  const base = { data: data(..."abcd"), pid: "p", day: day(1), revision: 1 };
  for (const t of tasks(base.data)) t.start = "";
  base.data.projects[0].studio = {
    order: [..."abcd"],
    batches: [[..."abcd"]],
    fixed: [],
  };
  for (const action of [
    { kind: "split", id: "b", mode: "detach" },
    { kind: "split", id: "b", mode: "one" },
    { kind: "fix", id: "b", owner: "dev", from: day(4), to: day(4), rate: 0.3 },
    { kind: "split", id: "b", mode: "all" },
  ]) {
    const draft = replay(base, [action], true);
    for (const order of ["abcd", "dcba", "abdc", "acbd", "cabd", "acdb"]) {
      const latest = structuredClone(base);
      latest.revision++;
      latest.data.projects[0].studio = {
        order: [...order],
        batches: [[...order]],
        fixed: [],
      };
      const rebase = () => replay(latest, rebaseActions(base, draft));
      if (action.mode !== "all" && ["acbd", "cabd", "acdb"].includes(order))
        assert.throws(rebase, /第 1 步.*批次/);
      else assert.deepEqual(rebase().project.studio.order, [...order]);
    }
  }
});

test("调序往返决定移出后剩余成员时，保留中间调序且不重放无关往返", () => {
  const base = { data: data(..."abcde"), pid: "p", day: day(1), revision: 1 };
  for (const t of tasks(base.data)) t.start = "";
  base.data.projects[0].studio = {
    order: [..."abcde"],
    batches: [[..."abc"]],
    fixed: [],
  };
  const rank = { kind: "priority", id: "b", target: "a" };
  const other = { kind: "priority", id: "d", target: "e" };
  for (const cut of [
    { kind: "split", id: "b", mode: "detach" },
    { kind: "split", id: "b", mode: "one" },
    { kind: "fix", id: "b", owner: "dev", from: day(4), to: day(4), rate: 0.2 },
  ]) {
    const draft = replay(
      base,
      [rank, cut, { kind: "release", ids: ["a", "c"] }, rank, other, other],
      true,
    );
    const commands = rebaseActions(base, draft);
    const same = replay(base, commands);
    assert.equal(
      projectSignature(same.project),
      projectSignature(draft.project),
    );
    const latest = structuredClone(base);
    latest.revision++;
    latest.data.projects[0].name = "更新后的名称";
    layout(latest.data).order = [..."abced"];
    const merged = replay(latest, commands);
    assert.deepEqual(merged.project.studio.order, [..."abced"]);
    assert.deepEqual(
      merged.project.studio.batches,
      draft.project.studio.batches,
    );
    assert.deepEqual(
      merged.project.features[0].tasks.map((t) => t.owner),
      ["", "dev", "", "dev", "dev"],
    );
    assert.equal(merged.project.name, "更新后的名称");
  }
  // D and E can also belong to the original batch. Their relative order
  // does not affect which side of B they occupy at the cut.
  layout(base.data).batches = [[..."abcde"]];
  const draft = replay(
    base,
    [
      rank,
      { kind: "split", id: "b", mode: "detach" },
      { kind: "release", ids: [..."acde"] },
      rank,
      other,
      other,
    ],
    true,
  );
  const latest = structuredClone(base);
  latest.revision++;
  latest.data.projects[0].studio = {
    order: [..."abced"],
    batches: [[..."abced"]],
    fixed: [],
  };
  const merged = replay(latest, rebaseActions(base, draft));
  assert.deepEqual(merged.project.studio.order, [..."abced"]);
  assert.deepEqual(merged.project.studio.batches, []);
});

test("重算改派不能重新合并另一端已拆开的批次；同版旧暂存可恢复", () => {
  const d = data("a", "b", "c");
  for (const task of tasks(d)) task.start = "";
  d.projects[0].studio = {
    order: ["a", "b", "c"],
    batches: [["a", "b"]],
    fixed: [],
  };
  const base = { data: d, pid: "p", day: day(1), revision: 1 };
  const action = { kind: "assign", ids: ["a", "b"], owner: "test" };
  const draft = replay(base, [action], true);
  const stale = structuredClone(base);
  stale.revision = 2;
  layout(stale.data).batches = [["a"], ["b"]];
  assert.throws(() => replay(stale, draft.actions), /批次/);
  const legacy = [
    { ...action, intent: action.ids.map(() => ({ owner: "dev", start: "" })) },
  ];
  const restored = replay(base, legacy, true);
  assert.deepEqual(restored.project, draft.project);
  assert.throws(() => replay(stale, restored.actions), /批次/);
  assert.throws(() => replay(stale, legacy), /旧草稿/);
  layout(stale.data).batches = [["a", "b"], ["c"]];
  assert.equal(
    replay(stale, draft.actions).project.features[0].tasks[0].owner,
    "test",
  );
});

test("抵消的连线不删除另一端新增的前置，保留本地调序与撤销历史", () => {
  const base = {
    data: data("a", "b", "c", "d"),
    pid: "p",
    day: day(1),
    revision: 1,
  };
  base.data.projects[0].studio = normalizeStudio(
    base.data,
    base.data.projects[0],
  );
  const link = { kind: "link", id: "a", target: "b" },
    unlink = { ...link, kind: "unlink" };
  const change = { kind: "priority", id: "c", target: "d" };
  for (const actions of [
    [change, link, unlink],
    [link, change, unlink],
    [link, unlink, change, link, unlink],
  ]) {
    const draft = replay(base, actions, true);
    const clean = rebaseActions(base, draft);
    assert.deepEqual(
      clean.map((c) => c.kind),
      ["priority"],
    );
    assert.equal(draft.actions.length, actions.length);
    for (const entry of [edge("a"), { id: "a", lag: 5, type: "SS" }]) {
      const latest = structuredClone(base);
      tasks(latest.data)[1].predecessors = [entry];
      const next = replay(latest, clean);
      assert.deepEqual(next.project.studio.order, ["a", "b", "d", "c"]);
      assert.deepEqual(next.project.features[0].tasks[1].predecessors, [entry]);
    }
  }
});

test("解除后恢复同义前置不重建另一端已解除的关系，真实约束变更要核对", () => {
  const base = {
    data: data("a", "b", "c", "d"),
    pid: "p",
    day: day(1),
    revision: 1,
  };
  const latest = structuredClone(base);
  const commands = [
    { kind: "unlink", id: "a", target: "b" },
    { kind: "priority", id: "c", target: "d" },
    { kind: "link", id: "a", target: "b" },
  ];
  tasks(base.data)[1].predecessors = [edge("a")];
  const original = replay(base, commands, true);
  const next = replay(latest, rebaseActions(base, original));
  assert.equal(next.project.features[0].tasks[1].predecessors, undefined);
  assert.deepEqual(next.project.studio.order, ["a", "b", "d", "c"]);
  tasks(base.data)[1].predecessors = [{ id: "a", type: "SS", lag: 2 }];
  const changed = replay(base, commands, true);
  assert.throws(() => replay(latest, rebaseActions(base, changed)), /依赖/);
});

test("临时连线导致真实调序时，重算不得跳过该调序或误删外部连线", () => {
  const base = {
    data: data("a", "b", "c"),
    pid: "p",
    day: day(1),
    revision: 1,
  };
  const commands = [
    { kind: "link", id: "b", target: "a" },
    { kind: "unlink", id: "b", target: "a" },
  ];
  const draft = replay(base, commands, true);
  const clean = rebaseActions(base, draft);
  assert.deepEqual(replay(base, clean).project, draft.project);
  const latest = structuredClone(base);
  tasks(latest.data)[0].predecessors = [edge("b")];
  assert.throws(() => replay(latest, clean), /依赖/);
});

test("分人再清除、整批移回不覆盖异端指派和日期，独立调序仍能保存", () => {
  for (const move of [false, true]) {
    const d = data("a", "b", "c", "d");
    const base = { data: d, pid: "p", day: day(1), revision: 1 };
    d.projects[0].studio = {
      order: ["a", "b", "c", "d"],
      batches: move ? [["a", "b"]] : [],
      fixed: [],
    };
    tasks(d)[1].start = day(5);
    if (!move) Object.assign(tasks(d)[0], { owner: "", start: "" });
    const ids = move ? ["a", "b"] : ["a"];
    const draft = replay(
      base,
      [
        move
          ? { kind: "move", ids, start: day(6) }
          : { kind: "assign", ids, owner: "dev" },
        { kind: "priority", id: "c", target: "d" },
        move ? { kind: "move", ids, start: day(4) } : { kind: "release", ids },
      ],
      true,
    );
    const latest = structuredClone(base);
    if (move) {
      tasks(latest.data)[0].start = day(11);
      tasks(latest.data)[1].start = day(12);
    } else {
      tasks(latest.data)[0].owner = "dev";
      layout(latest.data).batches = [["a"]];
    }
    const next = replay(latest, rebaseActions(base, draft));
    assert.deepEqual(next.project.studio.order, ["a", "b", "d", "c"]);
    assert.deepEqual(next.project.features[0].tasks, tasks(latest.data));
    assert.deepEqual(next.project.studio.batches, move ? [["a", "b"]] : []);
    assert.deepEqual(
      layout(latest.data).batches,
      move ? [["a", "b"]] : [["a"]],
    );
    assert.equal(next.actions.length, 1);
  }
});

test("同批平移往返与改派分别核对，不得用新负责人覆盖异端日期", () => {
  const d = data("a", "b", "c", "d");
  d.projects[0].studio = {
    order: ["a", "b", "c", "d"],
    batches: [["a", "b"]],
    fixed: [],
  };
  tasks(d)[1].start = day(5);
  const base = { data: d, pid: "p", day: day(1), revision: 1 };
  const ids = ["a", "b"],
    out = { kind: "move", ids, start: day(6) },
    back = { ...out, start: day(4) },
    assign = { kind: "assign", ids, owner: "test" };
  for (const actions of [
    [out, back, assign],
    [out, assign, back],
    [assign, out, back],
  ]) {
    const draft = replay(base, actions, true);
    const clean = rebaseActions(base, draft);
    assert.deepEqual(
      clean.map((c) => c.kind),
      ["assign"],
    );
    assert.deepEqual(replay(base, clean).project, draft.project);
    const latest = structuredClone(base);
    tasks(latest.data)[0].start = day(11);
    tasks(latest.data)[1].start = day(12);
    assert.throws(() => replay(latest, clean), /日期/);
  }
});

test("跨版本平移再拆批，任何成员的原日期变化都要先核对，同版旧草稿补齐日期", () => {
  const d = data("a", "b");
  d.projects[0].studio = {
    order: ["a", "b"],
    batches: [["a", "b"]],
    fixed: [],
  };
  tasks(d)[1].start = day(5);
  const base = { data: d, pid: "p", day: day(1), revision: 1 };
  const draft = replay(
    base,
    [
      { kind: "move", ids: ["a", "b"], start: day(6) },
      { kind: "split", id: "a", mode: "all" },
      { kind: "move", ids: ["a"], start: day(4) },
    ],
    true,
  );
  const legacy = structuredClone(draft.actions);
  delete legacy[0].intent.starts;
  const restored = replay(base, legacy, true);
  assert.deepEqual(restored.project, draft.project);
  for (const branch of [draft, restored]) {
    const clean = rebaseActions(base, branch);
    const remote = structuredClone(base);
    remote.revision++;
    remote.data.projects[0].name = "更名";
    assert.deepEqual(
      replay(remote, clean).project.features[0].tasks.map((t) => t.start),
      [day(4), day(7)],
    );
    for (let i = 0; i < 2; i++) {
      const changed = structuredClone(remote);
      tasks(changed.data)[i].start = day(11);
      assert.throws(() => replay(changed, clean), /日期/);
      assert.equal(tasks(changed.data)[i].start, day(11));
    }
  }
});
test("连线引起的调序确认使用最新树中的同名编号与各自的原步号", () => {
  const d = data("a", "b", "c", "d", "e", "f");
  for (const task of tasks(d)) task.name = "开发";
  const changes = replay({ data: d, pid: "p", day: day(1), revision: 1 }, [
    { kind: "link", id: "c", target: "d" },
    { kind: "link", id: "b", target: "a" },
    { kind: "link", id: "f", target: "e" },
  ]).linkReview;
  assert.deepEqual(
    changes.map(({ step, id }) => [step, id]),
    [
      [2, "b"],
      [2, "a"],
      [3, "f"],
      [3, "e"],
    ],
  );
  for (const { name, id } of changes) assert.ok(name.includes("编号 " + id));
});

test("余量重排往返只改变字段顺序时不生成差异，真实曲线和可选字段变化仍可见", () => {
  const d = data("a");
  const p = d.projects[0];
  p.studio = { order: ["a"], batches: [["a"]], fixed: [] };
  const task = tasks(d)[0];
  Object.assign(task, {
    profile: [0.35],
    skills: [{ name: "联调", level: 2 }],
    kind: "集成",
    order: 1,
  });
  const copy = structuredClone(p);
  const after = copy.features[0].tasks[0];
  delete after.profile;
  after.profile = [0.35];
  after.skills = [{ level: 2, name: "联调" }];
  assert.equal(projectSignature(copy), projectSignature(p));
  assert.deepEqual(describeChanges(p, copy), []);
  for (const fields of [
    { profile: [0.53] },
    { skills: [{ name: "联调", level: 3 }] },
    { kind: "开发" },
    { order: 2 },
  ]) {
    copy.features[0].tasks[0] = { ...after, ...fields };
    assert.notEqual(projectSignature(copy), projectSignature(p));
    assert.deepEqual(
      describeChanges(p, copy).map((r) => r.id),
      ["a"],
    );
  }
  task.profile = [0.35, 0.65];
  copy.features[0].tasks[0] = { ...after, profile: [0.65, 0.35] };
  assert.notEqual(projectSignature(copy), projectSignature(p));
  assert.equal(describeChanges(p, copy).length, 1);
});

test("余量往返不得在重算中覆盖他端投入，同时保留本地调序", () => {
  for (const extra of [
    { order: 1 },
    { locked: false },
    { skills: [] },
    { kind: "联调" },
    { skills: [{ name: "集成", level: 1 }] },
  ]) {
    const d = data("a", "b", "c", "d");
    d.people[0].windows = [{ from: day(4), to: day(4), rate: 0.35 }];
    d.people[0].skills = [{ name: "集成", level: 2 }];
    for (const t of tasks(d).slice(1)) t.owner = "";
    Object.assign(tasks(d)[0], { profile: [0.35], ...extra });
    d.projects[0].studio = {
      order: ["a", "b", "c", "d"],
      batches: [["a"]],
      fixed: [],
    };
    const base = { data: d, pid: "p", day: day(1), revision: 1 };
    const move = { kind: "move", ids: ["a"], refit: true };
    const past = [];
    const draft = replay(
      base,
      [
        { kind: "priority", id: "c", target: "d" },
        { ...move, start: day(8) },
        { ...move, start: day(4) },
      ],
      true,
      past,
    );
    assert.deepEqual(draft.project.features[0].tasks, tasks(d));
    const latest = structuredClone(base);
    latest.revision++;
    tasks(latest.data)[0].profile = [0.15];
    for (const branch of [draft, { ...draft, past }]) {
      const clean = rebaseActions(base, branch);
      assert.deepEqual(
        clean.map((cmd) => cmd.kind),
        ["priority"],
      );
      const next = replay(latest, clean);
      assert.deepEqual(next.project.features[0].tasks, tasks(latest.data));
      assert.deepEqual(next.project.studio.order, ["a", "b", "d", "c"]);
    }
  }
});

test("整批按余量重排再拆批，不能覆盖任一成员的远端投入曲线", () => {
  const d = data("a", "b");
  d.people[0].windows = [{ from: day(4), to: day(4), rate: 0.35 }];
  d.projects[0].studio = {
    order: ["a", "b"],
    batches: [["a", "b"]],
    fixed: [],
  };
  tasks(d)[1].start = day(5);
  for (const task of tasks(d)) task.profile = [0.35];
  const base = { data: d, pid: "p", day: day(1), revision: 1 };
  const batch = { kind: "move", ids: ["a", "b"], start: day(8), refit: true };
  const draft = replay(
    base,
    [
      batch,
      { kind: "split", id: "a", mode: "all" },
      { kind: "move", ids: ["a"], start: day(4), refit: true },
    ],
    true,
  );
  assert.deepEqual(draft.project.features[0].tasks[0], tasks(d)[0]);
  const steps = rebaseActions(base, draft);
  const latest = structuredClone(base);
  latest.revision++;
  latest.data.projects[0].name = "新名称";
  const next = replay(latest, steps);
  assert.deepEqual(
    next.project.features[0].tasks,
    draft.project.features[0].tasks,
  );
  assert.deepEqual(next.actions, draft.actions);
  for (const id of [0, 1]) {
    const remote = structuredClone(latest);
    tasks(remote.data)[id].profile = [0.15, 0.65];
    assert.throws(() => replay(remote, steps), /第 1 步.*投入/);
    assert.deepEqual(tasks(remote.data)[id].profile, [0.15, 0.65]);
    const shift = replay(base, [{ ...batch, refit: false }], true);
    const shifted = replay(remote, rebaseActions(base, shift));
    assert.deepEqual(
      shifted.project.features[0].tasks[id].profile,
      [0.15, 0.65],
    );
  }
});

test("重排重算只核对原曲线，不把容量变化推导的中间曲线当作他人修改", () => {
  const d = data("a");
  d.projects[0].studio = { order: ["a"], batches: [["a"]], fixed: [] };
  const base = { data: d, pid: "p", day: day(1), revision: 1 };
  const move = { kind: "move", ids: ["a"], refit: true };
  const draft = replay(
    base,
    [
      { ...move, start: day(5) },
      { ...move, start: day(6) },
    ],
    true,
  );
  const latest = structuredClone(base);
  latest.revision++;
  latest.data.people[0].windows = [{ from: day(5), to: day(6), rate: 0.4 }];
  const next = replay(latest, rebaseActions(base, draft));
  assert.deepEqual(next.project.features[0].tasks[0].profile, [0.4]);
  assert.deepEqual(replay(latest, next.actions, true).project, next.project);
});

test("已确认的余量落位作为后续固定投入的核对基准，不影响原始暂存命令", () => {
  const d = data("a");
  d.projects[0].studio = { order: ["a"], batches: [["a"]], fixed: [] };
  tasks(d)[0].start = "";
  d.people[0].windows = [{ from: day(4), to: day(4), rate: 0.35 }];
  const base = { data: d, pid: "p", day: day(1), revision: 1 };
  const first = { kind: "move", ids: ["a"], start: day(4) };
  const last = {
    kind: "fix",
    id: "a",
    owner: "dev",
    from: day(6),
    to: day(7),
    rate: 0.25,
  };
  const draft = replay(base, [first, last], true);
  const updated = structuredClone(base);
  updated.revision++;
  tasks(updated.data)[0].profile = [0.3];
  assert.throws(
    () => replay(updated, rebaseActions(base, draft)),
    /第 1 步.*投入/,
  );
  updated.data.projects[0] = replay(base, [first], true).project;
  const remaining = rebaseActions(base, draft, 1);
  const next = replay(updated, remaining);
  assert.deepEqual(next.project, draft.project);
  assert.deepEqual(next.actions, draft.actions.slice(1));
  tasks(updated.data)[0].profile = [0.2];
  assert.throws(() => replay(updated, remaining), /第 2 步.*投入/);
});

test("重新连回默认前置不增加变化，类型、间隔与开发准出仍区分", () => {
  const d = data("a", "b", "c");
  const project = d.projects[0];
  project.studio = normalizeStudio(d, project);
  const base = { data: d, pid: "p", day: day(1), revision: 1 };
  for (const edge of [
    { id: "a", lag: 0 },
    { lag: 0, id: "a", type: "FS" },
    { id: "a", lag: 1 },
    { id: "a", lag: 0, type: "SS" },
    { id: "a", gate: "release", lag: 0 },
  ]) {
    tasks(d)[2].predecessors = [edge, { id: "b", lag: 0 }];
    const next = replay(
      base,
      [
        { kind: "unlink", id: "a", target: "c" },
        { kind: "link", id: "a", target: "c" },
      ],
      true,
    ).project;
    const changed = edge.lag !== 0 || edge.type === "SS" || !!edge.gate;
    assert.equal(projectSignature(project) !== projectSignature(next), changed);
    assert.equal(describeChanges(project, next).length, Number(changed));
  }
});

test("汇总节点的历史对比忽略等价前置的顺序，识别间隔变化", () => {
  const p = project("p", ["a", "b", "c"]);
  p.features[0].predecessors = [edge("ext1"), edge("ext2")];
  const q = structuredClone(p);
  q.features[0].predecessors.reverse();
  q.features[0].predecessors[0].type = "FS";
  let tree = compareVersionTrees([p], [q]);
  assert.deepEqual(tree.before, tree.after);
  q.features[0].predecessors[0].lag = 1;
  tree = compareVersionTrees([p], [q]);
  assert.notDeepEqual(tree.before, tree.after);
});

test("沉浸排期保留原曲线，只标记已释放的正投入，开发与修复按各自截止日计算", () => {
  for (const [dev, repair] of [
    [false, false],
    [true, false],
    [false, true],
    [true, true],
  ]) {
    const d = data("a");
    const t = tasks(d)[0];
    Object.assign(t, {
      days: 2.2,
      delivery: {
        strategy: "after",
        unit: "work",
        testDays: 1,
        actual: day(4),
        repair: 0.2,
        ...(dev ? { freeDevelopment: day(4) } : {}),
        ...(repair ? { freeRepair: day(6) } : {}),
      },
    });
    const ctx = makeStudio(d, d.projects[0], day(4));
    assert.deepEqual(
      [...(ctx.released.get("a")?.days ?? [])],
      [...(dev ? [day(5)] : []), ...(repair ? [day(7)] : [])],
    );
    assert.equal(
      ctx.released.get("a")?.cents ?? 0,
      (dev ? 100 : 0) + (repair ? 20 : 0),
    );
    assert.equal(ctx.dates.get("a").get(day(5)), 1);
    assert.equal(ctx.dates.get("a").get(day(7)), 0.2);
    assert.equal(ctx.task("a").days, 2.2);
  }
});

test("只有外部前置的项目按本项目优先级排序，复用工作组依赖图", () => {
  const d = data("a", "b");
  const [p] = d.projects;
  const gate = project("gate", ["g"]);
  d.projects.push(gate);
  tasks(d)[0].predecessors = [edge("g")];
  const normal = normalizeStudio(d, p);
  const graph = studioGraph(d);
  let scans = 0;
  Object.defineProperty(gate, "phases", {
    get() {
      scans++;
      return [];
    },
  });
  assert.deepEqual(normalizeStudio(d, p, graph), normal);
  assert.deepEqual(normal.order, ["a", "b"]);
  assert.equal(scans, 0);
  // A summary edge back into this project does impose a local order.
  gate.features[0].predecessors = [edge("b")];
  assert.deepEqual(normalizeStudio(d, p, studioGraph(d)).order, ["b", "a"]);
});

test("选人仅计算共享成员和候选人的外部公共投入，保存仍保留全部原始投入", () => {
  for (const count of [0, 5]) {
    const d = data("a");
    const bg = project(
      "support",
      Array.from({ length: count }, (_, i) => "task" + i),
    );
    d.projects.push(bg);
    for (const t of bg.features[0].tasks) t.owner = "other";
    d.people.push({ ...d.people[0], id: "other", name: "other" });
    tasks(d)[0].start = "";
    bg.overheads = ["dev", "test", "other"].map((owner, i) => ({
      id: "fee" + i,
      name: owner,
      owner,
      mode: "rate",
      scope: "project",
      rate: 0.2,
    }));
    const before = structuredClone(d);
    const charges = (candidate) =>
      studioScope(d, "p", candidate).projects[1].overheads.map((o) => o.owner);
    assert.deepEqual(charges(), ["dev"]);
    assert.deepEqual(charges("test"), ["dev", "test"]);
    const assigned = run(d, "p", day(1), {
      kind: "assign",
      ids: ["a"],
      owner: "test",
    });
    const booked = run(assigned, "p", day(1), {
      kind: "move",
      ids: ["a"],
      start: day(4),
    });
    assert.equal(tasks(booked)[0].profile[0], 0.8);
    assert.equal(booked.projects[1], bg);
    assert.deepEqual(d, before);
  }
});

test("单项不成组，解散与移出都保留任务，旧单项与独立任务仍可合并", () => {
  const d = data("a", "b", "c");
  d.projects[0].studio = {
    order: ["a", "b", "c"],
    batches: [["a"], ["b", "c"]],
    fixed: [],
  };
  const snapshot = structuredClone(d);
  assert.deepEqual(makeStudio(d, d.projects[0], day(1)).layout.batches, [
    ["b", "c"],
  ]);
  const all = mergeStudioBatches(d, "p", "a", "b");
  assert.deepEqual(layout(all).batches, [["a", "b", "c"]]);
  const split = splitStudioBatch(all, "p", "c", "one");
  assert.deepEqual(layout(split).batches, [["a", "b"]]);
  for (const mode of ["all", "detach"]) {
    const apart = splitStudioBatch(all, "p", "b", mode);
    assert.deepEqual(layout(apart).batches, []);
    assert.deepEqual(tasks(apart), tasks(d));
    assert.deepEqual(layout(groupStudioTasks(apart, "p", ["b"])).batches, []);
    assert.deepEqual(layout(mergeStudioBatches(apart, "p", "a", "b")).batches, [
      ["a", "b"],
    ]);
  }
  assert.deepEqual(d, snapshot);
});
