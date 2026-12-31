import assert from "node:assert/strict";
import test from "node:test";
import {
  fixedTarget,
  canResumeFixed,
  makeStudio,
  samePlacement,
  run,
  suggestDay,
  replayWithSteps,
} from "../src/ui/studio/draft.ts";
import {
  assignmentRequests,
  assignmentBalance,
  assignmentMonth,
  assignmentWindows,
  assignmentHistory,
  placementReplay,
  suggestionMonth,
  carryBatchStarts,
  preview,
  preservingCandidate,
  previewBatchStart,
  restoreBatchStarts,
  revisedDates,
} from "../src/ui/studio/assignment.ts";
import { analyze, schedule } from "../src/domain/plan.ts";
import { studioRemaining } from "../src/domain/studioCapacity.ts";

const day = (n) => "2027-01-" + String(n).padStart(2, "0");
const task = (id, start = "", days = 1) => ({
  id,
  name: id,
  owner: "",
  days,
  start,
  rate: 1,
});
function setup(tasks) {
  const p = {
    id: "p",
    name: "试排",
    from: day(4),
    to: day(31),
    features: [],
    phases: [],
    marks: [],
    rootTasks: tasks,
  };
  const other = {
    ...p,
    id: "q",
    rootTasks: [{ ...task("ext", day(4), 0.6), rate: 0.6, owner: "dev" }],
  };
  const data = {
    projects: [p, other],
    people: [
      { id: "dev", name: "开发", rate: 1, windows: [], color: 0, role: "" },
    ],
    calendar: {},
  };
  return makeStudio(data, p, day(1));
}

function compare(ctx, ids, expected) {
  const firstDay = day(1);
  const start = suggestDay(ctx, ids, firstDay);
  const gen = preview({ ctx, ids, firstDay, start }, "dev");
  let result = gen.next();
  while (!result.done) result = gen.next();
  const apply = (cmd) => {
    const next = run(ctx.data, ctx.project.id, ctx.day, cmd);
    ctx = makeStudio(next, next.projects[0], ctx.day);
  };
  apply({ kind: "assign", ids, owner: "dev" });
  const pending = ids.filter((id) => !ctx.task(id).start);
  for (const id of ctx.layout.order) {
    if (!pending.includes(id)) continue;
    const batch = ctx.batches.get(id) ?? [id];
    if (batch[0] !== id) continue;
    apply({
      kind: "move",
      ids: batch,
      start: suggestDay(ctx, batch, firstDay),
    });
  }
  const end = pending
    .map((id) => schedule(ctx.task(id), ctx.data.calendar).end)
    .sort()
    .at(-1);
  assert.equal(end, day(expected));
  assert.equal(
    result.value.label,
    (pending.length < ids.length ? "待排项" : "") +
      "预计 1/" +
      expected +
      " 完成",
  );
}

test("隔项选人按同一份余量和依赖逐段试排，不随分段数重读公共投入", () => {
  const tasks = Array.from({ length: 60 }, (_, i) => ({
    ...task("t" + i, "", 0.4),
    ...(i && !(i % 2) && { predecessors: [{ id: "t" + (i - 2), lag: 0 }] }),
  }));
  const ctx = setup(tasks);
  let reads = 0;
  ctx.data.projects[1].overheads = [
    {
      id: "duty",
      name: "值守",
      owner: "dev",
      rate: 0.2,
      mode: "rate",
      get scope() {
        reads++;
        return "project";
      },
    },
  ];
  const count = (n) => {
    reads = 0;
    const ids = Array.from({ length: n }, (_, i) => "t" + i * 2);
    const gen = preview({ ctx, ids, firstDay: day(1), start: day(4) }, "dev");
    let result = gen.next();
    assert.equal(result.done, false);
    while (!result.done) result = gen.next();
    assert.equal(result.value.starts?.size, n, result.value.reason);
    assert.equal(result.value.starts.get("t2"), day(6));
    if (n === 30) assert.equal(result.value.label, "预计 2/15 完成");
    assert.ok(tasks.every((t) => !t.start && !t.owner));
    return reads;
  };
  const small = count(2);
  assert.ok(small > 0);
  assert.equal(count(30), small);
});

test("保期人数与逐人成批试排一致，合并同日投入并计入跨项目余量、技能及依赖", () => {
  for (const blocked of [false, true]) {
    const skill = { name: "测试", level: 2 };
    const { data, project } = setup([
      { ...task("a", day(4), 0.4), owner: "dev", skills: [skill] },
      {
        ...task("b", day(4), 0.9),
        owner: "source",
        profile: [0.35],
        ...(blocked && { predecessors: [{ id: "missing", lag: 0 }] }),
      },
      task("missing"),
    ]);
    const [dev] = data.people;
    dev.skills = [skill];
    for (const [id, overrides] of [
      ["source", {}],
      ["exact", { rate: 0.75 }],
      ["extra", { rate: 0.8, role: "硬件" }],
      ["partial", { rate: 0.74 }],
      ["junior", { skills: [{ ...skill, level: 1 }] }],
      ["window", { windows: [{ from: day(5), to: day(5), rate: 0.54 }] }],
    ])
      data.people.push({ ...dev, id, name: id, ...overrides });
    const ctx = makeStudio(data, project, day(1));
    for (const ids of [["a"], ["b"], ["a", "b"]]) {
      const selection = { ctx, ids, start: day(4), firstDay: day(1) };
      const estimates = new Map();
      const check = preservingCandidate(selection, estimates);
      const expected = data.people.filter(({ id }) => {
        if (ids.every((key) => ctx.task(key).owner === id)) return false;
        const row = preview(selection, id).next().value;
        return !row.blocked && !row.refit;
      });
      const matches = data.people.filter(check);
      assert.deepEqual(matches, expected);
      assert.ok(estimates.size < data.people.length - 1);
    }
  }
});

test("未确认的平移起点只跟随相同负责人、起点和成员的已排批次", () => {
  const ctx = setup(
    ["a", "b"].map((id, i) => ({
      ...task(id, day(4 + i)),
      owner: "dev",
    })),
  );
  const ids = ["a", "b"];
  const next = structuredClone(ctx.project);
  next.studio = { order: ids, batches: [ids], fixed: [] };
  next.name = "异端仅改名";
  assert.ok(samePlacement(ctx, ids, next));
  for (const update of [
    (p) => (p.studio.batches = [["a"], ["b"]]),
    (p) => (p.studio.batches = [["b", "a"]]),
    (p) => (p.rootTasks[1].owner = "other"),
    (p) => (p.rootTasks[1].start = day(7)),
    (p) => (p.rootTasks[1].start = ""),
    (p) => p.rootTasks.pop(),
  ]) {
    const changed = structuredClone(next);
    update(changed);
    assert.equal(samePlacement(ctx, ids, changed), false);
  }
  next.studio.batches = [];
  assert.ok(samePlacement(ctx, ["a"], next));
  next.studio.fixed = [{ id: "a", from: day(4), to: day(4), rate: 1 }];
  assert.equal(samePlacement(ctx, ["a"], next), false);
});

test("固定投入表单绑定打开时的原排期，撤销、换批和目标失效时不套用旧输入", () => {
  const ctx = setup([task("a"), task("b")]);
  const project = ctx.project;
  const current = { data: ctx.data, day: ctx.day };
  const input = {
    id: "a",
    owner: "dev",
    target: fixedTarget(ctx.task("a"), ctx.layout),
  };
  const renamed = structuredClone(project);
  renamed.rootTasks[0].name = "更新标题";
  assert.ok(canResumeFixed(input, renamed, current));
  renamed.studio = { order: ["a", "b"], batches: [["a"]], fixed: [] };
  assert.ok(
    canResumeFixed(input, renamed, current),
    "旧版单项组不改变固定投入对象",
  );
  for (const update of [
    (p) => p.rootTasks.shift(),
    (p, t) => (t.owner = "dev"),
    (p, t) => (t.start = day(12)),
    (p, t) => (t.profile = [0.65]),
    (p, t) => (t.days = 2),
    (p, t) => (t.lineage = ["work"]),
    (p, t) => (t.locked = true),
    (p, t) => (t.mode = "event"),
    (p) => (p.freezeUntil = "2099-12-31"),
    (p) => (p.studio = { order: ["a", "b"], batches: [["a", "b"]], fixed: [] }),
  ]) {
    const changed = structuredClone(project);
    update(changed, changed.rootTasks[0]);
    assert.equal(canResumeFixed(input, changed, current), false);
  }
  assert.equal(
    canResumeFixed(input, project, {
      ...current,
      data: { ...ctx.data, people: [] },
    }),
    false,
  );
  const period = { id: "a", from: day(29), to: day(31), rate: 0.4 };
  const fixed = structuredClone(project);
  fixed.studio = { order: ["a", "b"], batches: [], fixed: [period] };
  const t = fixed.rootTasks[0];
  Object.assign(t, { owner: "dev", start: day(29), rate: 0.4, days: 0.4 });
  const original = { ...input, target: fixedTarget(t, fixed.studio) };
  current.data.calendar[day(30)] = true;
  t.days = 0.8;
  assert.ok(canResumeFixed(original, fixed, current));
  period.to = day(30);
  assert.equal(canResumeFixed(original, fixed, current), false);
  assert.equal(canResumeFixed(original, project, current), false);
});

test("冻结后没有工作日时起点留空，末日仍可用时能用完最后 0.01 人日", () => {
  const end = "2099-12-31";
  const {
    data,
    project,
    day: today,
  } = setup([{ ...task("a", "", 0.01), owner: "dev" }]);
  project.from = "2099-12-01";
  project.to = end;
  Object.assign(data.projects[1].rootTasks[0], {
    start: end,
    days: 0.99,
    rate: 0.99,
  });
  for (const [freeze, working, expected] of [
    [end, true, ""],
    ["2099-12-30", false, ""],
    ["2099-12-30", true, end],
  ]) {
    project.freezeUntil = freeze;
    data.calendar[end] = working;
    const ctx = makeStudio(data, project, today);
    const start = suggestDay(ctx, ["a"], project.from);
    assert.equal(start, expected);
    assert.equal(ctx.fixedBlock("a"), ctx.freezeNotice);
    if (!start) {
      assert.ok(ctx.freezeNotice.includes(freeze));
      assert.equal(
        preview(
          { ctx, ids: ["a"], firstDay: project.from, start },
          "dev",
        ).next().value.label,
        "可先分人",
      );
    } else {
      assert.equal(ctx.freezeNotice, "");
      assert.equal(previewBatchStart(ctx, ["a"], start), end);
    }
  }
});

test("键盘直达未选中批次与完整虚线预览使用同一个实际起点，不占用草稿余量", () => {
  for (const full of [false, true]) {
    const ids = ["a", "b"];
    const {
      data,
      project,
      day: today,
    } = setup(ids.map((id) => ({ ...task(id), owner: "dev" })));
    project.studio = { order: ids, batches: [ids], fixed: [] };
    if (full)
      Object.assign(data.projects[1].rootTasks[0], { days: 5, rate: 1 });
    const before = structuredClone(data);
    const ctx = makeStudio(data, project, today);
    const placed = run(data, project.id, today, {
      kind: "move",
      ids,
      start: day(4),
    });
    const visible = makeStudio(placed, placed.projects[0], today).batchSummary(
      ids,
    ).start;
    assert.equal(visible, day(full ? 11 : 4));
    assert.equal(previewBatchStart(ctx, ids, day(4)), visible);
    assert.deepEqual(data, before);
  }
});

test("选人余量以已排项最早正投入日为准，混选仍保留待排起点和清空状态", () => {
  const ctx = setup([
    task("a", day(29), 0.2),
    { ...task("b", day(27), 0.2), profile: [0, 0.2] },
    task("c"),
  ]);
  const balance = (ids, starts = new Map()) =>
    assignmentBalance({ ctx, ids, start: day(4), firstDay: day(1) }, starts)
      .date;
  assert.equal(balance(["a"]), day(29));
  assert.equal(balance(["b"]), day(28));
  assert.equal(balance(["a", "b"]), day(28));
  assert.equal(balance(["b", "a"]), day(28));
  assert.equal(balance(["b", "c"]), day(4));
  assert.equal(balance(["a", "c"], new Map([["c", day(12)]])), day(12));
  assert.equal(balance(["a", "c"], new Map([["c", ""]])), "");
});

test("越界起点不能用默认日期显示余量或预估交期，仍可以先分人", () => {
  const ctx = setup([task("a"), task("b"), task("c")]);
  for (const invalid of ["1999-12-31", "2100-01-01", "10000-01-01"]) {
    for (const multiple of [false, true]) {
      const ids = multiple ? ["a", "c"] : ["a"];
      const start = multiple ? day(4) : invalid;
      const requested = new Map([["a", start]]);
      if (multiple) requested.set("c", invalid);
      const selection = { ctx, ids, start, requested, firstDay: day(1) };
      assert.equal(assignmentBalance(selection, requested).date, "");
      const first = preview(selection, "dev").next();
      assert.equal(first.done, true);
      assert.equal(first.value.label, "可先分人");
    }
  }
});

test("手填待排起点保留原值，试排余量按今天、项目开始和解冻后的首个工作日计算", () => {
  for (const [today, from, freezeUntil, expected] of [
    [1, 4, undefined, 4],
    [1, 4, 8, 11],
    [1, 11, undefined, 11],
    [8, 4, undefined, 8],
    [5, 6, 7, 8],
  ]) {
    const { data, project } = setup([{ ...task("a", "", 0.4), owner: "dev" }]);
    Object.assign(project, {
      from: day(from),
      freezeUntil: freezeUntil && day(freezeUntil),
    });
    Object.assign(data.projects[1].rootTasks[0], {
      start: day(expected),
      days: 0.63,
      rate: 0.63,
    });
    const ctx = makeStudio(data, project, day(today));
    const selection = { ctx, ids: ["a"], start: day(4), firstDay: day(1) };
    const requested = new Map([["a", day(4)]]);
    const { date: balance, notice } = assignmentBalance(selection, requested);
    assert.equal(!!notice, expected !== 4);
    assert.equal(balance, day(expected));
    assert.equal(
      studioRemaining(ctx.candidateModel(), "dev", balance, data.calendar),
      0.37,
    );
    assert.equal(previewBatchStart(ctx, ["a"], day(4)), balance);
    const placed = run(data, project.id, ctx.day, {
      kind: "move",
      ids: ["a"],
      start: day(4),
    });
    assert.deepEqual(
      schedule(placed.projects[0].rootTasks[0], data.calendar).slots.map(
        (slot) => slot.load,
      ),
      [0.37, 0.03],
    );
    assert.equal(requested.get("a"), day(4));
  }
});

test("试排首日随调休和补班更新，日期上限后没有工作日时不展示余量", () => {
  const { data, project } = setup([task("a")]);
  function balance(start) {
    const ctx = makeStudio(data, project, day(1));
    return assignmentBalance(
      { ctx, ids: ["a"], start, firstDay: day(1) },
      new Map(),
    );
  }
  assert.equal(balance(day(9)).date, day(11));
  data.calendar[day(9)] = true;
  assert.deepEqual(balance(day(9)), { date: day(9) });
  data.calendar["2099-12-31"] = false;
  const last = balance("2099-12-31");
  assert.equal(last.date, "");
  assert.match(last.notice, /没有可排期的工作日/);
});

test("混选从首个待排批次建议日起估算，已排任务前后两种顺序与实际落位一致", () => {
  for (const first of [true, false]) {
    const tasks = [
      task("a", first ? day(25) : ""),
      task("b", first ? "" : day(25)),
    ];
    compare(setup(tasks), ["a", "b"], first ? 26 : 5);
  }
});

test("混选改派后按新的交期建议后续批次起点，保留手填日期和清空状态", () => {
  for (const leading of [false, true]) {
    const ctx = setup([
      ...(leading ? [task("prev", "", 0.1)] : []),
      task("a", day(4), 0.41),
      task("b", "", 0.25),
    ]);
    const ids = ctx.layout.order;
    const firstDay = day(1);
    const initial = suggestDay(ctx, ids, firstDay);
    for (const manual of [undefined, day(5), ""]) {
      const gen = preview(
        {
          ctx,
          ids,
          firstDay,
          start: manual ?? initial,
          ...(manual !== undefined && {
            startFor: "b",
            requested: new Map([["b", manual]]),
          }),
        },
        "dev",
      );
      let next = gen.next();
      while (!next.done) next = gen.next();
      assert.ok(next.value.refit);
      if (manual === "") {
        assert.equal(next.value.label, "可先分人");
        assert.equal(next.value.starts, undefined);
        continue;
      }
      const data = run(ctx.data, "p", ctx.day, {
        kind: "assign",
        owner: "dev",
        ids,
        refit: true,
      });
      const board = makeStudio(data, data.projects[0], ctx.day);
      const start = manual ?? suggestDay(board, ["b"], firstDay);
      assert.equal(start, manual ?? day(6));
      assert.equal(next.value.starts.get("b"), start);
      assert.equal(
        next.value.label,
        manual ? "待排项预计 1/5 完成" : "待排项预计 1/6 完成",
      );
    }
  }
});

test("单项独立排期，反向加选时仍按优先级依次预估成组任务和独立项", () => {
  const ctx = setup([..."abcd"].map((id) => task(id, "", 0.2)));
  for (const [ids, batches, expected, end] of [
    [["a"], [], [["a", day(4)]], 4],
    [
      ["d", "a"],
      [],
      [
        ["a", day(4)],
        ["d", day(5)],
      ],
      5,
    ],
    [
      ["d", "b", "a"],
      [["a", "b"]],
      [
        ["a", day(4)],
        ["d", day(5)],
      ],
      5,
    ],
  ]) {
    const data = run(ctx.data, "p", ctx.day, {
      kind: "assign",
      ids,
      owner: "dev",
    });
    const board = makeStudio(data, data.projects[0], ctx.day);
    assert.deepEqual(data.projects[0].studio.batches, batches);
    assert.deepEqual(board.layout.batches, batches);
    assert.deepEqual([...board.batches.keys()], batches.flat());
    const gen = preview({ ctx, ids, firstDay: day(1), start: day(4) }, "dev");
    let result = gen.next();
    while (!result.done) result = gen.next();
    assert.deepEqual([...result.value.starts], expected);
    compare(ctx, ids, end);
  }
});

test("相邻项可共享当天余量，分段试排按顺序采用各批的实际建议日期", () => {
  const ctx = setup(["a", "b", "c"].map((id) => task(id, "", 0.2)));
  compare(ctx, ["a", "c"], 5);
  compare(ctx, ["a", "b"], 4);
  compare(
    setup([task("a"), task("b", day(25)), task("c")]),
    ["a", "b", "c"],
    26,
  );
});

test("外项推迟首批后，后续批次按落位自动定位到的月份继续试排", () => {
  for (const across of [false, true]) {
    const { data, project } = setup([
      { ...task("a"), predecessors: [{ id: "ext", lag: 0 }] },
      task("b", day(4)),
      task("c"),
    ]);
    project.to = "2027-03-31";
    data.projects[1].rootTasks[0].start = day(across ? 29 : 28);
    const ctx = makeStudio(data, project, day(1));
    const gen = preview(
      { ctx, ids: ["a", "c"], firstDay: day(1), start: day(4) },
      "dev",
    );
    let result = gen.next();
    while (!result.done) result = gen.next();
    assert.equal(
      result.value.label,
      across ? "预计 2/2 完成" : "预计 1/29 完成",
    );
  }
});

test("前批跨月时，预计交期和后续建议按整批起止判断，不随批内人日拆分变化", () => {
  for (const first of [1, 2]) {
    for (const across of [true, false]) {
      const { data, project } = setup([
        task("a", "", first),
        task("b", "", 3 - first),
        task("c", day(4)),
        task("d"),
      ]);
      project.to = "2027-03-31";
      const ctx = makeStudio(data, project, day(1));
      const ids = ["a", "b", "d"];
      const firstDay = "2027-02-01";
      const start = day(across ? 29 : 26);
      const gen = preview({ ctx, ids, start, firstDay }, "dev");
      let result = gen.next();
      while (!result.done) result = gen.next();
      assert.equal(result.value.starts.get("d"), across ? firstDay : day(5));
      assert.equal(
        result.value.label,
        across ? "预计 2/3 完成" : "预计 1/28 完成",
      );
      const assigned = run(data, "p", day(1), {
        kind: "assign",
        ids,
        owner: "dev",
      });
      const windows = assignmentWindows(undefined, assigned.projects[0], {
        month: "2027-02",
        members: new Set(ids),
      });
      const placed = run(assigned, "p", day(1), {
        kind: "move",
        ids: ["a", "b"],
        start,
      });
      const next = makeStudio(placed, placed.projects[0], day(1));
      assert.equal(
        assignmentMonth(next, "d", windows),
        across ? "2027-02" : "2027-01",
      );
    }
  }
});

test("不同选区合批后，仅同次分人的前批成员影响后续建议月份", () => {
  const { data, project } = setup([
    { ...task("a", day(29)), owner: "dev" },
    { ...task("b", "2027-02-01"), owner: "dev" },
    { ...task("d"), owner: "dev" },
  ]);
  project.to = "2027-03-31";
  project.studio = {
    order: ["a", "b", "d"],
    batches: [["a", "b"], ["d"]],
    fixed: [],
  };
  const ctx = makeStudio(data, project, day(1));
  for (const month of ["2027-01", "2027-02"]) {
    const a = { month },
      b = { month };
    const windows = new Map([
      ["a", a],
      ["b", b],
    ]);
    windows.set("d", b);
    assert.equal(assignmentMonth(ctx, "d", windows), "2027-02");
    windows.set("d", a);
    assert.equal(assignmentMonth(ctx, "d", windows), "2027-01");
  }
});

test("重算后建议月份跟随同次分人的前批最新排期，不受中间已排项或旧视口影响", () => {
  const origin = { month: "2027-01" };
  const window = new Map([
    ["a", origin],
    ["c", origin],
  ]);
  for (const gap of [true, false]) {
    for (const start of [day(6), "2027-02-01"]) {
      const ctx = setup([
        { ...task("a", start), owner: "dev" },
        task("b", gap ? day(4) : ""),
        { ...task("c"), owner: "dev" },
      ]);
      ctx.project.to = "2027-03-31";
      const month = assignmentMonth(ctx, "c", window);
      assert.equal(month, start.slice(0, 7));
      const placed = run(ctx.data, "p", day(1), {
        kind: "move",
        ids: ["c"],
        start: suggestDay(ctx, ["c"], month + "-01"),
      });
      assert.equal(
        placed.projects[0].rootTasks[2].start,
        start === day(6) ? day(gap ? 5 : 7) : "2027-02-02",
      );
      assert.equal(assignmentMonth(ctx, "a", window), "2027-01");
    }
  }
});

test("跨月混选只有一项待排时沿用本次预估月份，不再影响原选区的其他批次", () => {
  const raw = setup([task("a"), task("b"), task("c", day(20)), task("d")]);
  const p = structuredClone(raw.project);
  p.to = "2027-03-31";
  for (const t of p.rootTasks) t.owner = "dev";
  p.studio = {
    order: [..."abcd"],
    batches: [["a"], ["b"], ["c"], ["d"]],
    fixed: [],
  };
  const jan = assignmentWindows(undefined, p, {
    month: "2027-01",
    members: new Set(["a", "b", "d"]),
  });
  p.rootTasks[3].start = "2027-02-01";
  const feb = assignmentWindows(jan, p, {
    month: "2027-02",
    members: new Set(["a", "c"]),
  });
  assert.equal(feb.get("a").month, "2027-02");
  assert.equal(feb.has("c"), false);
  assert.equal(jan.get("a").month, "2027-01");
  p.rootTasks[0].start = "2027-02-01";
  const ctx = makeStudio(
    { ...raw.data, projects: [p, raw.data.projects[1]] },
    p,
    day(1),
  );
  assert.equal(assignmentMonth(ctx, "b", feb), "2027-01");
  assert.equal(assignmentMonth(ctx, "b", jan), "2027-02");
});

test("单独分人也固定建议月份，同月独立分配互不影响，原批次换人保留起点月份", () => {
  const raw = setup([task("a"), task("c")]);
  const p = structuredClone(raw.project);
  p.to = "2027-03-31";
  for (const t of p.rootTasks) t.owner = "dev";
  p.studio = { order: ["a", "c"], batches: [["a"], ["c"]], fixed: [] };
  const single = (id, month = "2027-01") => ({
    month,
    members: new Set([id]),
    sameBatch: true,
  });
  const a = assignmentWindows(undefined, p, single("a"));
  const both = assignmentWindows(a, p, single("c"));
  p.rootTasks[1].start = "2027-02-01";
  const updated = assignmentWindows(both, p, single("a", "2027-02"));
  const view = () =>
    makeStudio({ ...raw.data, projects: [p, raw.data.projects[1]] }, p, day(1));
  assert.equal(assignmentMonth(view(), "a", updated), "2027-01");
  p.rootTasks[1].start = "";
  p.rootTasks[0].start = "2027-02-01";
  assert.equal(assignmentMonth(view(), "c", both), "2027-01");
});

test("跨月后拆分前批保留每个任务的分人月份，解除指派后不再沿用", () => {
  const raw = setup([..."abcd"].map((id) => ({ ...task(id), owner: "dev" })));
  const p = structuredClone(raw.project);
  p.studio = { order: [..."abcd"], batches: [["a", "b"], ["d"]], fixed: [] };
  const original = assignmentWindows(undefined, p, {
    month: "2027-01",
    members: new Set(["a", "b", "d"]),
  });
  p.rootTasks[3].start = "2027-02-01";
  for (const groups of [
    [["a"], ["b"], ["d"]],
    [["b"], ["d"]],
    [["b", "a"], ["d"]],
  ]) {
    p.studio.batches = groups;
    const saved = assignmentWindows(original, p);
    for (const id of ["a", "b", "d"])
      assert.equal(saved.get(id)?.month, "2027-01");
    assert.equal(saved.has("c"), false);
  }
  p.rootTasks[0].owner = "";
  assert.equal(assignmentWindows(original, p).has("a"), false);
});

test("重算跳过抵消的步骤后，撤销清除找回原分人月份及手填日期，重做不串用", () => {
  const { project } = setup([
    { ...task("a"), owner: "dev" },
    task("b"),
    { ...task("c"), owner: "dev" },
  ]);
  project.studio = { order: [..."abc"], batches: [["a"], ["c"]], fixed: [] };
  const jan = { month: "2027-01", members: new Set(["a", "c"]) };
  const previous = [
    {
      project,
      actions: [],
      stepOffset: 2,
      startMonths: assignmentWindows(undefined, project, jan),
      starts: new Map([["a", day(13)]]),
    },
    {
      project,
      actions: [{ kind: "release", ids: ["a"] }],
      stepOffset: 2,
      startMonths: undefined,
    },
  ];
  const rebuilt = [
    { project, actions: [] },
    { project, actions: [previous[1].actions[0]] },
  ];
  const [prior, after] = assignmentHistory(
    previous,
    rebuilt,
    [3, 4],
    [previous[1].actions[0], { kind: "priority", id: "b", target: "c" }],
  );
  assert.equal(prior.startMonths.get("a").month, "2027-01");
  assert.equal(prior.starts.get("a"), day(13));
  assert.equal(after.startMonths.size, 0);
  assert.equal(after.starts, undefined);
  assert.deepEqual(rebuilt[0], { project, actions: [] });
});

test("重建撤销记录只读取有起点的批次，保留换序和独立项的空值，排除拆并与已排项", () => {
  const other = Array.from({ length: 2500 }, (_, i) => ["t" + i]);
  const ids = [...other.flat(), ..."abcdefgh"];
  const tasks = ids.map((id) => ({ ...task(id), owner: "dev" }));
  const project = (order, batches) => ({
    features: [],
    rootTasks: tasks,
    studio: { order, batches: [...other, ...batches], fixed: [] },
  });
  const before = project(ids, [["a", "b"], ["c", "d"], ["h"]]);
  const after = project(
    [...other.flat(), ..."bacdefgh"],
    [["b", "a"], ["c"], ["d"], ["f", "g"], ["h"]],
  );
  after.rootTasks = tasks.map((t) =>
    t.id === "h" ? { ...t, start: day(5) } : t,
  );
  let unrelatedReads = 0;
  class Inputs extends Map {
    get(id) {
      if (!this.has(id)) unrelatedReads++;
      return super.get(id);
    }
  }
  const actions = Array.from({ length: 30 }, () => ({
    kind: "priority",
    id: "t0",
    target: "t1",
  }));
  const previous = actions.map((_, i) => ({
    project: before,
    actions: actions.slice(0, i),
    starts: new Inputs([
      ["a", i % 2 ? "" : day(10)],
      ["c", day(11)],
      ["e", ""],
      ["f", day(12)],
      ["h", day(13)],
    ]),
  }));
  const past = assignmentHistory(
    previous,
    previous.map(({ actions }) => ({ actions, project: after })),
    actions.map((_, i) => i + 1),
    actions,
  );
  assert.equal(past.length, 30);
  for (const [i, snapshot] of past.entries())
    assert.deepEqual(
      [...snapshot.starts],
      [
        ["b", i % 2 ? "" : day(10)],
        ["e", ""],
      ],
    );
  assert.equal(unrelatedReads, 0);
});

test("连续重算保留已超出撤销范围的分人月份，撤销首次分人仍恢复空记录", () => {
  const { project } = setup([
    { ...task("a", day(11)), owner: "dev" },
    { ...task("b"), owner: "dev" },
  ]);
  const actions = [
    { kind: "assign", ids: ["b"], owner: "dev" },
    { kind: "move", ids: ["a"], start: day(12) },
  ];
  const snapshots = actions.map((_, i) => ({
    project,
    actions: actions.slice(0, i),
  }));
  const months = new Map([["b", { month: "2027-02" }]]);
  let past = assignmentHistory([], snapshots, [1, 2], actions);
  for (let i = 0; i < 3; i++) {
    assert.equal(past.length, 1);
    const before = past[0];
    const restored =
      "startMonths" in before
        ? before.startMonths
        : assignmentWindows(months, before.project);
    assert.equal(restored?.get("b")?.month, "2027-02");
    past = assignmentHistory(past, snapshots, [1, 2], actions);
  }
  const initial = assignmentHistory(
    [{ ...snapshots[0], startMonths: undefined }],
    snapshots,
    [1, 2],
    actions,
  );
  assert.equal(initial[0].startMonths.size, 0);
});

test("重算遇到失去原始输入的批次操作只保留其后连续的撤销步骤", () => {
  const { project } = setup([task("a"), task("b")]);
  const rank = { kind: "priority", id: "a", target: "b" };
  for (const kind of [
    "assign",
    "release",
    "fix",
    "merge",
    "split",
    "move",
    "link",
    "unlink",
    "priority",
  ]) {
    const actions = [rank, { kind }, rank];
    const past = actions.map((_, i) => ({
      project,
      actions: actions.slice(0, i),
    }));
    const after = { ...past[2], stepOffset: 32 };
    const rebuilt = assignmentHistory([after], past, [2, 4, 35], actions);
    const expected = ["assign", "release", "fix", "merge", "split"].includes(
      kind,
    )
      ? [2]
      : [0, 1, 2];
    assert.deepEqual(
      rebuilt.map((s) => s.actions.length),
      expected,
      kind,
    );
  }
});

test("往返移动不改变其他批次的建议月，保留独立调序和实际移动过的同批任务", () => {
  const navigation = { month: "2027-01" };
  const a = task("a", day(28), 4);
  const b = task("b", day(22));
  const c = task("c", day(7), 4);
  const { project } = setup([a, b, c]);
  const ctx = setup([a, { ...b, start: day(21) }, { ...c, start: day(28) }]);
  const first = {
    navigation,
    id: "a",
    month: navigation.month,
    step: 4,
    span: { start: "2027-02-08", end: "2027-02-11" },
  };
  const second = {
    ...first,
    month: "2027-02",
    step: 5,
    previous: first,
    span: { start: day(28), end: "2027-02-02" },
  };
  const last = { ...second, id: "c", step: 6, previous: second };
  for (const ids of [["a"], ["a", "b"]]) {
    const actions = [
      { kind: "priority", id: "b", target: "c" },
      { kind: "move", ids, start: "2027-02-08" },
      { kind: "move", ids, start: day(28) },
      { kind: "move", ids: ["c"], start: day(28) },
    ];
    const draft = { actions, stepOffset: 2, project: ctx.project };
    assert.equal(
      suggestionMonth(navigation, last, draft, project, ctx),
      ids.length === 1 ? navigation.month : "2027-02",
    );
    const manual = { month: "2027-03" };
    assert.equal(
      suggestionMonth(manual, last, draft, project, ctx),
      manual.month,
    );
  }
});

test("跨月重算只沿用保留的落位步骤，撤销恢复到该步之前的建议月份", () => {
  const { project } = setup([task("a", day(29)), task("b")]);
  const navigation = { month: "2027-01" };
  const placement = { navigation, month: navigation.month, id: "a", step: 3 };
  const move = { kind: "move", ids: ["a"], start: day(29) };
  const previous = [
    { project, actions: [], stepOffset: 2 },
    { project, actions: [move], stepOffset: 2, placement },
  ];
  const rebuilt = [
    { project, actions: [] },
    { project, actions: [move] },
  ];
  const trace = placementReplay(placement, {});
  trace.observe(3, 1, new Map());
  const [before, after] = assignmentHistory(
    previous,
    rebuilt,
    [3, 4],
    [move, { kind: "priority", id: "a", target: "b" }],
    trace.current,
  );
  assert.equal(before.placement, undefined);
  assert.equal(after.placement.navigation, navigation);
  assert.equal(after.placement.step, 1);
  const skipped = placementReplay(placement, {});
  skipped.observe(4, 1, new Map());
  assert.equal(skipped.current, undefined);
  assert.equal(placement.step, 3);
});

test("重算逐步推导跨月建议，手动翻月截断此前的落位，重做沿用重算结果", () => {
  const { data } = setup([
    { ...task("a"), owner: "dev" },
    { ...task("b", day(11), 4), owner: "dev" },
  ]);
  data.projects[0].to = "2027-03-31";
  data.projects[0].studio = {
    order: ["a", "b"],
    batches: [["a"], ["b"]],
    fixed: [],
  };
  data.calendar[day(29)] = false;
  const base = { data, pid: "p", day: day(1), revision: 2 };
  const actions = [
    { kind: "move", ids: ["a"], start: day(29), draftStep: 3 },
    { kind: "move", ids: ["b"], start: day(28), draftStep: 5 },
  ];
  const navigation = { month: "2027-01" };
  const a = { navigation, id: "a", month: "2027-01", step: 3 };
  for (const previous of [a, undefined]) {
    const b = { navigation, id: "b", month: "2027-01", step: 5, previous };
    const trace = placementReplay(b, data.calendar);
    const past = [];
    const { steps, draft } = replayWithSteps(
      base,
      actions,
      true,
      past,
      trace.observe,
    );
    assert.deepEqual(steps, [3, 5]);
    assert.equal(draft.project.rootTasks[0].start, "2027-02-01");
    assert.equal(trace.current.month, previous ? "2027-02" : "2027-01");
    assert.equal(trace.current.step, 2);
    const [before, afterA] = assignmentHistory(
      [],
      past,
      steps,
      draft.actions,
      trace.current,
    );
    assert.equal(before.placement, undefined);
    assert.equal(afterA.placement, trace.current.previous);
    assert.equal(afterA.placement?.step, previous ? 1 : undefined);
  }
});

test("迟到回执已确认的落位提供建议月份，但只撤销和重放后续改动", () => {
  const { data } = setup([
    { ...task("a", "2027-02-01"), owner: "dev" },
    { ...task("b", day(11), 4), owner: "dev" },
  ]);
  data.projects[0].to = "2027-03-31";
  data.projects[0].studio = {
    order: ["a", "b"],
    batches: [["a"], ["b"]],
    fixed: [],
  };
  data.calendar[day(29)] = false;
  const base = { data, pid: "p", day: day(1), revision: 3 };
  const navigation = { month: "2027-01" };
  const a = { navigation, id: "a", month: navigation.month, step: 3 };
  const b = { navigation, id: "b", month: "2027-02", step: 4, previous: a };
  const action = { kind: "move", ids: ["b"], start: day(28), draftStep: 4 };
  const trace = placementReplay(b, data.calendar, {
    project: data.projects[0],
    confirmed: [{ kind: "move", ids: ["a"] }],
    offset: 2,
  });
  const past = [];
  const { draft, steps } = replayWithSteps(
    base,
    [action],
    true,
    past,
    trace.observe,
  );
  assert.equal(trace.current.month, "2027-02");
  assert.deepEqual(steps, [4]);
  assert.equal(draft.actions.length, 1);
  const [before] = assignmentHistory(
    [],
    past,
    steps,
    draft.actions,
    trace.current,
  );
  assert.equal(before.actions.length, 0);
  assert.equal(before.placement.step, 0);
  assert.equal(before.placement.id, "a");
  assert.equal(before.placement.previous, undefined);
  assert.equal(before.project.rootTasks[0].start, "2027-02-01");
  const again = placementReplay(trace.current, data.calendar, {
    project: data.projects[0],
  });
  replayWithSteps(base, [{ ...action, draftStep: 1 }], true, [], again.observe);
  assert.equal(again.current.month, "2027-02");
  const cleared = structuredClone(base);
  cleared.data.projects[0].rootTasks[0].start = "";
  const latest = placementReplay(trace.current, cleared.data.calendar, {
    project: cleared.data.projects[0],
  });
  replayWithSteps(
    cleared,
    [{ ...action, draftStep: 1 }],
    true,
    [],
    latest.observe,
  );
  assert.equal(latest.current.month, "2027-01");
  assert.equal(
    placementReplay(b, data.calendar, { project: data.projects[0], offset: 2 })
      .current,
    undefined,
  );
});

test("已确认的多次落位在新版逐项推算，调序撤销不回到旧月份", () => {
  const { project } = setup([task("a", "2027-03-01"), task("b", day(28), 4)]);
  const navigation = { month: "2027-01" };
  const calendar = { [day(29)]: false };
  const a = {
    navigation,
    id: "a",
    step: 1,
    month: navigation.month,
    span: { start: "2027-02-01", end: "2027-02-01" },
  };
  const b = { navigation, id: "b", step: 2, month: "2027-02", previous: a };
  const confirmed = ["a", "b"].map((id) => ({ kind: "move", ids: [id] }));
  const { current } = placementReplay(b, calendar, { project, confirmed });
  assert.equal(current.month, "2027-03");
  assert.equal(current.step, 0);
  const { items } = analyze({ projects: [project], calendar, people: [] });
  const noRescan = new Proxy(calendar, {
    get() {
      throw Error("已确认的排期不能再次逐日计算");
    },
  });
  assert.deepEqual(
    placementReplay(b, noRescan, { project, confirmed, items }).current,
    current,
  );
  const [beforeRank] = assignmentHistory(
    [],
    [{ project, actions: [] }],
    [3],
    [{ kind: "priority", id: "a", target: "b" }],
    current,
  );
  assert.equal(beforeRank.placement.month, "2027-03");
  project.rootTasks[0].start = "2027-02-01";
  assert.equal(
    placementReplay(current, calendar, { project }).current.month,
    "2027-02",
  );
  project.rootTasks.shift();
  assert.equal(
    placementReplay(current, calendar, { project }).current.month,
    "2027-01",
  );
});

test("同一行或整批再次移动后，确认前缀中早先的落位仍按当时的日期推算", () => {
  const { project } = setup([task("a", day(28), 4), task("b", day(28), 4)]);
  const navigation = { month: "2027-01" };
  const calendar = { [day(29)]: false };
  const a = {
    navigation,
    id: "a",
    step: 1,
    month: navigation.month,
    span: { start: "2027-02-01", end: "2027-02-04" },
  };
  for (const id of ["a", "b"]) {
    const b = { navigation, id, step: 2, month: "2027-02", previous: a };
    const confirmed = [
      { kind: "move", ids: ["a"] },
      { kind: "move", ids: ["a", "b"] },
    ];
    const { current } = placementReplay(b, calendar, { project, confirmed });
    assert.equal(current.month, "2027-02");
    assert.equal(
      placementReplay(current, calendar, { project }).current.month,
      "2027-02",
    );
    // A cleared task does not move the suggested month. Re-reading the
    // restored dates must give the same result as going straight to them.
    const cleared = structuredClone(project);
    cleared.rootTasks[0].start = "";
    const { items } = analyze({ projects: [cleared], calendar, people: [] });
    for (const model of [undefined, items]) {
      for (const [tip, prefix] of [
        [b, confirmed],
        [current, []],
      ]) {
        const middle = placementReplay(tip, calendar, {
          project: cleared,
          confirmed: prefix,
          items: model,
        }).current;
        assert.equal(middle.month, "2027-01");
        const restored = placementReplay(middle, calendar, { project }).current;
        assert.deepEqual(restored, current);
      }
    }
  }
});

test("重算跨月建议以批内实际操作行为准，早于最近三十步的落位仍参与推算", () => {
  const { data } = setup([
    { ...task("a"), owner: "dev" },
    { ...task("second"), owner: "dev" },
    { ...task("b", day(11), 8), owner: "dev" },
  ]);
  const project = data.projects[0];
  project.to = "2027-03-31";
  project.studio = {
    order: ["a", "second", "b"],
    batches: [["a", "second"], ["b"]],
    fixed: [],
  };
  data.calendar[day(29)] = false;
  const base = { data, pid: "p", day: day(1), revision: 2 };
  const navigation = { month: "2027-01" };
  const moves = [
    { kind: "move", ids: ["a", "second"], start: day(28) },
    ...Array.from({ length: 34 }, (_, i) => ({
      kind: "move",
      ids: ["b"],
      start: day(25 + (i % 2)),
    })),
  ];
  for (const [operated, month] of [
    ["a", "2027-01"],
    ["second", "2027-02"],
  ]) {
    const tip = moves.reduce(
      (previous, _, i) => ({
        navigation,
        previous,
        step: i + 1,
        id: i ? "b" : operated,
        month: navigation.month,
      }),
      undefined,
    );
    const trace = placementReplay(tip, data.calendar);
    const past = [];
    const { steps, draft } = replayWithSteps(
      base,
      moves,
      true,
      past,
      trace.observe,
    );
    assert.equal(draft.project.rootTasks[1].start, "2027-02-01");
    assert.equal(trace.current.month, month);
    assert.equal(past.length, 30);
    for (const snapshot of assignmentHistory(
      [],
      past,
      steps,
      draft.actions,
      trace.current,
    )) {
      assert.equal(snapshot.placement.month, month);
      assert.equal(snapshot.placement.step, snapshot.actions.length);
    }
  }
});

test("向前加选另一批时手填日期只用于原待排批次", () => {
  const ctx = setup([task("a"), task("b"), task("c")]);
  const gen = preview(
    { ctx, ids: ["a", "c"], firstDay: day(1), start: day(29), startFor: "c" },
    "dev",
  );
  let result = gen.next();
  while (!result.done) result = gen.next();
  assert.equal(result.value.label, "预计 1/29 完成");
  assert.deepEqual(
    [...result.value.starts],
    [
      ["a", day(4)],
      ["c", day(29)],
    ],
  );
});

test("待排起点随批次保留，落位、拆分、合并均不把起点转给其他成员", () => {
  const before = [["a", "b"], ["c"], ["d", "e"], ["f"], ["g"]];
  const byId = new Map(
    before.flatMap((batch) => batch.map((id) => [id, batch])),
  );
  const starts = new Map([
    ["a", day(29)],
    ["c", ""],
    ["d", day(8)],
    ["f", day(9)],
    ["g", day(10)],
  ]);
  const kept = carryBatchStarts(starts, byId, [
    ["c"],
    ["b", "a"],
    ["d"],
    ["e"],
    ["f", "g"],
  ]);
  assert.deepEqual(
    [...kept],
    [
      ["c", ""],
      ["b", day(29)],
    ],
  );
  assert.deepEqual(
    [...carryBatchStarts(kept, new Map([["c", ["c"]]]), [["c"]], "c")],
    [],
  );
  assert.equal(starts.size, 5);
});

test("历史操作只恢复未受更新的起点，撤销或重做落位不遗留已用日期", () => {
  const raw = setup([task("a"), task("b"), task("c"), task("d", day(5))]);
  const assigned = run(raw.data, "p", day(1), {
    kind: "assign",
    ids: ["a", "c", "d"],
    owner: "dev",
  });
  const ctx = makeStudio(assigned, assigned.projects[0], day(1));
  const target = structuredClone(ctx.project);
  target.rootTasks[0].start = day(15);
  target.rootTasks[3].start = "";
  for (const input of ["", day(29)]) {
    const starts = restoreBatchStarts(
      ctx,
      new Map([
        ["a", day(9)],
        ["c", input],
      ]),
      target,
      new Map([
        ["c", day(8)],
        ["d", day(7)],
      ]),
    );
    assert.deepEqual([...starts], [["c", input]]);
  }
});

test("撤销固定投入找回未使用的批次起点，固定任一成员均不消耗原输入", () => {
  const raw = setup([..."abc"].map((id) => ({ ...task(id), owner: "dev" })));
  for (const batches of [[], [["a"]], [["a", "b", "c"]]]) {
    const p = {
      ...raw.project,
      studio: { order: [..."abc"], fixed: [], batches },
    };
    const data = { ...raw.data, projects: [p] };
    const pending = makeStudio(data, p, day(1));
    for (const id of batches[0] ?? ["a"]) {
      const edited = run(data, "p", day(1), {
        kind: "fix",
        id,
        owner: "dev",
        from: day(11),
        to: day(12),
        rate: 0.5,
      });
      const fixed = makeStudio(edited, edited.projects[0], day(1));
      assert.ok(fixed.fixed.has(id));
      for (const value of ["", day(29)]) {
        const previous = new Map([["a", value]]);
        const during = restoreBatchStarts(pending, previous, fixed.project);
        assert.equal(during, undefined);
        assert.deepEqual(
          restoreBatchStarts(fixed, during, p, previous),
          previous,
          id,
        );
      }
    }
  }
});

test("未成批的待排项独立保留手填值或空值，确认、清除及并入其他批次不继承旧建议", () => {
  const ctx = setup([task("a"), { ...task("c"), owner: "dev" }, task("b")]);
  const target = structuredClone(ctx.project);
  target.studio = { order: ["b", "a", "c"], batches: [], fixed: [] };
  for (const value of [day(29), ""]) {
    const hints = new Map([["c", value]]);
    assert.deepEqual(restoreBatchStarts(ctx, hints, target, undefined), hints);
    assert.deepEqual(
      restoreBatchStarts(ctx, hints, ctx.project, new Map([["c", day(5)]])),
      hints,
    );
    for (const change of [{ start: day(12) }, { owner: "" }]) {
      const edited = structuredClone(target);
      Object.assign(edited.rootTasks[1], change);
      assert.equal(
        restoreBatchStarts(ctx, hints, edited, undefined),
        undefined,
      );
    }
    const merged = structuredClone(target);
    merged.rootTasks[0].owner = "dev";
    merged.studio.batches = [["a", "c"]];
    assert.equal(restoreBatchStarts(ctx, hints, merged, undefined), undefined);
  }
});

test("加选两个独立待排项时，每批沿用自己的手填日期和空值", () => {
  const ctx = setup(
    ["a", "b", "c"].map((id) => ({ ...task(id), owner: "dev" })),
  );
  const ids = ["a", "c"];
  for (const value of [day(29), ""]) {
    const requested = new Map([
      ["a", value],
      ["c", day(13)],
    ]);
    const gen = preview(
      { ctx, ids, firstDay: day(1), startFor: "c", start: day(13), requested },
      "dev",
    );
    let result = gen.next();
    while (!result.done) result = gen.next();
    if (value) {
      assert.equal(result.value.label, "预计 1/29 完成");
      assert.deepEqual(result.value.starts, requested);
    } else assert.equal(result.value.label, "可先分人");
  }
});

test("相邻项合批前核对不同的手填起点，相同日期仍能正常分人", () => {
  const ctx = setup(["a", "b"].map((id) => ({ ...task(id), owner: "dev" })));
  for (const date of ["", day(13), day(14)]) {
    const requested = new Map([
      ["a", day(13)],
      ["b", date],
    ]);
    const gen = preview(
      { ctx, ids: ["a", "b"], firstDay: day(1), start: day(13), requested },
      "dev",
    );
    let result = gen.next();
    while (!result.done) result = gen.next();
    if (date === day(13)) assert.equal(result.value.label, "预计 1/14 完成");
    else {
      assert.equal(result.value.blocked, true);
      assert.match(result.value.reason, /「a」.*「b」.*起点不同/);
    }
  }
});

test("已取消或消耗的起点不因继续撤销其他调序而恢复", () => {
  const raw = setup(
    ["a", "b", "c"].map((id) => ({ ...task(id), owner: "dev" })),
  );
  const project = {
    ...raw.project,
    studio: { order: ["a", "b", "c"], batches: [["a", "b"]], fixed: [] },
  };
  const ctx = makeStudio({ ...raw.data, projects: [project] }, project, day(1));
  for (const value of [day(12), ""]) {
    const past = new Map([
      ["a", value],
      ["c", value],
    ]);
    assert.equal(restoreBatchStarts(ctx, undefined, project, past), undefined);
    assert.deepEqual(
      restoreBatchStarts(ctx, new Map([["c", ""]]), project, past),
      new Map([["c", ""]]),
    );
  }
});

test("旧版单项批次与独立项兼容，撤销、重做及重算保留最新日期、空值或取消状态", () => {
  const single = setup([{ ...task("a"), owner: "dev" }]);
  const project = {
    ...single.project,
    studio: { order: ["a"], batches: [["a"]], fixed: [] },
  };
  const grouped = makeStudio(
    { ...single.data, projects: [project] },
    project,
    day(1),
  );
  const past = new Map([["a", day(11)]]);
  for (const [before, after] of [
    [single, grouped],
    [grouped, single],
  ]) {
    for (const value of [day(29), "", undefined]) {
      const current = value === undefined ? undefined : new Map([["a", value]]);
      assert.deepEqual(
        restoreBatchStarts(before, current, after.project, past),
        current,
      );
      const [snapshot] = assignmentHistory(
        [{ actions: [], project: before.project, starts: current }],
        [{ actions: [], project: after.project }],
        [1],
        [{ kind: "release", ids: ["a"] }],
      );
      assert.deepEqual(snapshot.starts, current);
    }
  }
});

test("双向合并相邻批次时沿用唯一或一致的手填起点，并显示具体冲突", () => {
  const ctx = setup([..."abcd"].map((id) => ({ ...task(id), owner: "dev" })));
  for (const ids of [[..."abcd"], [..."cdab"]]) {
    for (const date of [day(29), ""]) {
      const expected = new Map([["a", date]]);
      const right = new Map([["c", date]]);
      for (const input of [expected, right, new Map([...right, ...expected])]) {
        assert.deepEqual(assignmentRequests(ctx, ids, input), {
          starts: expected,
          conflict: "",
        });
      }
      const mixed = new Map([...right, ["a", day(13)]]);
      assert.match(
        assignmentRequests(ctx, ids, mixed).conflict,
        /「a」.*「c」.*起点不同/,
      );
    }
  }
});

test("批量改派按各项原交期计算最大延期，重叠区间只读取一次补班日", () => {
  const tasks = [4, 5, 6].map((n) => task("t" + n, day(n)));
  const ctx = setup(tasks);
  const next = structuredClone(ctx.data);
  next.projects[0].rootTasks.forEach((t, i) => {
    t.owner = "dev";
    t.start = day([13, 12, 14][i]);
  });
  const ids = tasks.map((t) => t.id);
  for (const holiday of [true, false]) {
    let reads = 0;
    next.calendar = {
      get "2027-01-09"() {
        reads++;
        return true;
      },
      "2027-01-11": !holiday,
    };
    const { finish } = revisedDates(ctx, next, ids, "dev");
    assert.equal(finish, `1/14 完成 · 单项最多延后 ${holiday ? 7 : 8} 工作日`);
    assert.equal(reads, 1);
  }
});

test("候选按原日余量改派，先看到晚几天与每天投入，混选待排项仍单独估算", () => {
  const before = setup([
    { ...task("a", day(4), 1), owner: "prev" },
    task("b", "", 1),
  ]);
  const selection = { ctx: before, firstDay: day(4), start: day(4) };
  const one = preview({ ...selection, ids: ["a"] }, "dev").next().value;
  assert.equal(one.refit?.finish, "1/5 完成 · 晚 1 工作日");
  assert.equal(one.refit?.loads, "0.4 + 0.6 人日");
  const two = preview({ ...selection, ids: ["a", "b"] }, "dev");
  let next = two.next();
  while (!next.done) {
    assert.deepEqual(next.value.refit, one.refit);
    next = two.next();
  }
  assert.deepEqual(next.value.refit, one.refit);
  assert.match(next.value.label, /待排项预计/);
  assert.equal(before.task("a").owner, "prev");
  assert.equal(before.task("b").start, "");
});
