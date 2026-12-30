import assert from "node:assert/strict";
import test from "node:test";
import {
  makeStudio,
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
  carryBatchStarts,
  preview,
  previewBatchStart,
  restoreBatchStarts,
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
  for (const batch of ctx.layout.batches) {
    if (pending.includes(batch[0]))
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
    { project, actions: [{ kind: "release", ids: ["a"] }], stepOffset: 2 },
  ];
  const rebuilt = [
    { project, actions: [] },
    { project, actions: [previous[1].actions[0]] },
  ];
  const [prior, after] = assignmentHistory(previous, rebuilt, [3, 4]);
  assert.equal(prior.startMonths.get("a").month, "2027-01");
  assert.equal(prior.starts.get("a"), day(13));
  assert.equal(after.startMonths.size, 0);
  assert.equal(after.starts, undefined);
  assert.deepEqual(rebuilt[0], { project, actions: [] });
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
    const [before, afterA] = assignmentHistory([], past, steps, trace.current);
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
  const [before] = assignmentHistory([], past, steps, trace.current);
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
    for (const snapshot of assignmentHistory([], past, steps, trace.current)) {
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

test("改派前后独立项和单项批次互转，撤销重做保留最新日期、空值或取消状态", () => {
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
