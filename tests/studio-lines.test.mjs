import test from "node:test";
import assert from "node:assert/strict";
import { wireLanes } from "../src/ui/studio/wireLanes.ts";
import { dateWindow } from "../src/domain/timeline.ts";
import { makeStudio, riskDate } from "../src/ui/studio/draft.ts";
import { rowGeometry, studioWindow } from "../src/ui/studio/studioWindow.ts";
import {
  deadlinePorts,
  insetWirePort,
  overdrawnWires,
  wireDrawing,
  wireKey,
  studioWires,
  wireMarkerScale,
} from "../src/ui/studio/studioWires.ts";

const first = "2027-01-27",
  last = "2027-02-03";
const { dates: days, position } = dateWindow(
  { first, count: 8 },
  { [first]: false, [last]: false },
);
function wires(
  edges,
  cell,
  { folded = false, focus = "", onlyFocus = false } = {},
) {
  const boxes = new Map();
  for (const id of ["a", "b", "c", "d"])
    boxes.set(id, {
      x: 4,
      right: 72,
      y: boxes.size * 58 + 29,
      start: true,
      end: true,
    });
  if (folded) boxes.set("b", boxes.get("a"));
  return studioWires({
    edges,
    boxes,
    days,
    first,
    last,
    position,
    width: days.length * cell,
    focus,
    onlyFocus,
  });
}

const edge = { id: "a", target: "d", type: "FS", from: days[1], to: days[2] };
test("同一天内靠得极近的直连保留两侧和逐条命中，分层、拐弯和日期边界仍单独绘制", () => {
  const [base] = wires([{ ...edge, bad: false }], 34);
  const fan = Array.from({ length: 512 }, (_, i) => ({
    ...base,
    id: "source-" + i,
    lane: undefined,
    x: 45,
    u: 56 + i / 256,
  }));
  const skipped = overdrawnWires(fan, 1, 200);
  assert.ok(skipped.size > 400);
  assert.ok(!skipped.has(fan[0]) && !skipped.has(fan.at(-1)));
  let last = fan[0];
  for (const line of fan) {
    if (!skipped.has(line)) last = line;
    assert.ok(line.u - last.u <= 0.125);
  }
  for (const diff of [
    { bad: true },
    { lit: !base.lit },
    { x: 44 },
    { lane: 50 },
    { to: days[1] },
    { from: days[0] },
    { a: { ...base.a, y: 0 } },
    { b: { ...base.b, y: 0 } },
    { u: 56.8 },
  ]) {
    const varied = [...fan];
    varied[7] = { ...varied[7], ...diff };
    const mask = overdrawnWires(varied, 1, 200);
    for (const i of [6, 7, 8]) assert.ok(!mask.has(varied[i]));
  }
  assert.equal(overdrawnWires(fan.slice(0, 40), 1, 200).size, 0);
  assert.equal(overdrawnWires(fan, 0.01, 200).size, 0);
  assert.equal(overdrawnWires(fan, 1, 60).size, 0);
  assert.equal(
    overdrawnWires(
      fan.map((e) => ({ ...e, lane: 66 })),
      1,
      200,
    ).size,
    0,
  );
});
test("密集折叠只共用同层同轨迹的箭头，点击能还原每条依赖", () => {
  const [base] = wires([{ ...edge, bad: false }], 34);
  const stack = Array.from({ length: 64 }, (_, i) => ({
    ...base,
    id: "s" + i,
    lane: 0,
  }));
  const other = [
    { x: base.x + 0.001 },
    { u: base.u - 0.001 },
    { a: { ...base.a, y: base.a.y + 1 } },
    { b: { ...base.b, y: base.b.y - 1 } },
    { lane: undefined },
    { lane: 0.001 },
    { lit: true },
    { bad: true },
    { bad: true, lit: true },
  ].map((diff, i) => ({ ...stack[0], id: "other" + i, ...diff }));
  const lines = [
    ...stack.slice(0, -1),
    ...other.slice(0, 6),
    stack.at(-1),
    ...other.slice(6),
  ];
  const { paths, covered } = wireDrawing(lines, true);
  assert.deepEqual(paths, lines.slice(63), "保留最上层原有的绘制位置");
  assert.equal(covered.size, 1);
  assert.deepEqual(
    new Set(covered.get(wireKey(stack.at(-1)))),
    new Set(stack.slice(0, -1).map(wireKey)),
  );
  assert.equal(wireDrawing(lines, false).paths, lines, "展开时走原路径");
  const small = stack.slice(0, 2);
  assert.equal(wireDrawing(small, true).paths, small);
});

test("缩放连线的开工、准出、交付分别落在对应列，普通列宽保留原来位置", () => {
  for (const cell of [0.003, 0.5, 3, 8, 12, 17, 23, 34, 87.2, 300]) {
    for (const type of ["SS", "FS", "FF", "SF"]) {
      const start = type[0] === "S",
        finish = type[1] === "F";
      const from = start ? 0 : 1,
        to = finish ? 3 : 2;
      const [line] = wires(
        [{ ...edge, type, from: days[from], to: days[to], release: !start }],
        cell,
      );
      const scale = wireMarkerScale(cell);
      assert.ok(line.x - 3 * scale >= from * cell);
      assert.ok(line.x + 3 * scale <= (from + 1) * cell);
      assert.ok(line.u - 4 * scale >= to * cell);
      assert.ok(line.u + 4 * scale <= (to + 1) * cell);
      if (cell >= 34) {
        assert.equal(scale, 1);
        assert.equal(line.x, from * cell + (start ? 12 : cell - 12));
        assert.equal(line.u, to * cell + (finish ? cell - 12 : 12));
      }
      assert.ok(line.lane >= 0 && line.lane <= days.length * cell);
    }
  }
});
test("折叠行同日汇入的多条箭头按顺序留在当日，相关过滤沿用整批成员", () => {
  const edges = [
    { ...edge, target: "b" },
    edge,
    { ...edge, id: "b" },
    { ...edge, id: "c" },
  ];
  for (const cell of [0.003, 1, 8, 16, 24, 34, 280]) {
    const lines = wires(edges, cell, {
      folded: true,
      focus: "a",
      onlyFocus: true,
    });
    assert.deepEqual(
      lines.map((line) => line.id),
      ["a", "b"],
    );
    const [left, right] = lines.map((line) => line.u);
    assert.ok(left < right);
    const radius = 4 * wireMarkerScale(cell);
    assert.ok(left - radius >= 2 * cell - 1e-10);
    assert.ok(right + radius <= 3 * cell + 1e-10);
    if (cell >= 34)
      assert.deepEqual([left, right], [2 * cell + 8, 3 * cell - 8]);
  }
});
test("折叠行的截止标签可避让上下方的连线，同批成员共用实际端点", () => {
  const lines = wires(
    [
      edge,
      { ...edge, id: "c", target: "b" },
      { ...edge, id: "d", target: "a", from: "2027-01-26" },
    ],
    12,
    { folded: true },
  );
  const [down, up] = lines;
  assert.equal(up.b, down.a);
  const boxes = new Map([
    ["a", down.a],
    ["d", down.b],
  ]);
  const ports = deadlinePorts(lines, boxes, ["a", "d"]);
  assert.deepEqual(ports.get(down.a), { top: [], bottom: [down.x, up.u] });
  assert.deepEqual(ports.get(down.b), { top: [down.u], bottom: [] });
  assert.equal(deadlinePorts(lines, boxes, []).size, 0);
});
test("仅区间内隐藏的日期吸附到相邻工作日边界，未排期项沿用占位条", () => {
  for (const cell of [0.003, 34, 120]) {
    for (const [date, boundary] of [
      ["2027-01-27", 0],
      ["2027-01-30", 2],
      ["2027-01-31", 2],
      ["2027-02-03", 4],
    ]) {
      const [line] = wires([{ ...edge, from: date, to: date }], cell);
      assert.equal(line?.x, boundary * cell);
      assert.equal(line.u, boundary * cell);
    }
    for (const date of ["2027-01-26", "2027-02-04"]) {
      assert.deepEqual(wires([{ ...edge, from: date }], cell), []);
      assert.deepEqual(wires([{ ...edge, to: date }], cell), []);
    }
    const [empty] = wires([{ ...edge, from: "", to: "" }], cell);
    assert.equal(empty.x, 64);
    assert.equal(empty.u, 12);
  }
});

test("首尾隐藏日期仍按真实边界定位，箭头与点击区完整留在图内", () => {
  for (const cell of [3.5, 7, 17, 34, 87.2]) {
    const width = cell * days.length;
    const radius = 4 * wireMarkerScale(cell);
    for (const [day, boundary] of [
      [first, 0],
      [last, width],
    ]) {
      const [line] = wires([{ ...edge, type: "FF", from: day, to: day }], cell);
      for (const x of [line.x, line.u]) {
        assert.equal(x, boundary);
        const marker = insetWirePort(x, width, radius);
        const hit = insetWirePort(x, width, 6);
        assert.ok(marker >= radius && marker <= width - radius);
        assert.ok(Math.abs(marker - x) <= radius + 1e-10);
        assert.ok(hit >= 6 && hit <= width - 6);
        assert.ok(Math.abs(marker - hit) + radius <= 6 + 1e-10);
      }
    }
    const [middle] = wires([{ ...edge, from: "2027-01-31" }], cell);
    assert.equal(insetWirePort(middle.x, width, radius), 2 * cell);
    assert.equal(insetWirePort(middle.x, width, 6), 2 * cell);
  }
});

test("定位依赖冲突始终选择箭头落点，实际交付跨月时不退回计划条", () => {
  for (const type of ["FF", "SF", "FS", "SS"]) {
    const finish = type[1] === "F";
    const a = {
      id: "a",
      name: "前置",
      owner: "",
      days: 1,
      rate: 1,
      start: type[0] === "F" ? "2027-01-08" : "2027-02-02",
      actual: "2027-02-02",
    };
    const b = {
      id: "b",
      name: "执行",
      owner: "",
      days: 1,
      rate: 1,
      start: finish ? "2027-01-11" : "2027-01-29",
      ...(finish ? { actual: "2027-02-01" } : { profile: [0] }),
      predecessors: [{ id: "a", type, lag: 0 }],
    };
    const p = {
      id: "p",
      name: "交付",
      from: "2027-01-04",
      to: "2027-03-31",
      features: [],
      marks: [],
      phases: [],
      rootTasks: [a, b],
    };
    const ctx = makeStudio(
      { calendar: {}, projects: [p], people: [] },
      p,
      "2027-02-04",
    );
    assert.ok(ctx.issues.has("b"));
    assert.equal(riskDate(ctx, "b"), "2027-02-01");
    assert.equal(riskDate(ctx, "b"), ctx.edges[0].to);
  }
});

test("计划条在上月时，依赖仍按本月实际完成或准出连线，未完成时不借用窗口边界", () => {
  const prior = "2027-01-11",
    from = "2027-02-01",
    to = "2027-02-02";
  const win = studioWindow({ first: from, count: 28 }, {});
  for (const [type, release] of [
    ["FS", false],
    ["FS", true],
    ["FF", false],
    ["SF", false],
  ]) {
    for (const actual of [true, false]) {
      const a = {
        id: "a",
        name: "开发",
        owner: "",
        days: 1,
        rate: 1,
        start: type[0] === "S" ? from : prior,
      };
      if (release) {
        a.days = 1.2;
        a.delivery = {
          unit: "work",
          testDays: 2,
          strategy: "custom",
          repair: 0.2,
          profile: [0.1, 0.1],
          ...(actual ? { actual: from } : {}),
        };
      } else if (actual && type[0] === "F") a.actual = from;
      const b = {
        id: "b",
        name: "联调",
        owner: "",
        days: 1,
        rate: 1,
        start: type[1] === "S" ? to : prior,
        ...(actual && type[1] === "F" ? { actual: to } : {}),
        predecessors: [
          { id: "a", type, lag: 0, ...(release ? { gate: "release" } : {}) },
        ],
      };
      const project = {
        id: "project",
        name: "跨月",
        from: prior,
        to: win.last,
        features: [],
        marks: [],
        phases: [],
        rootTasks: [a, b],
      };
      const ctx = makeStudio(
        { calendar: {}, projects: [project], people: [] },
        project,
        "2027-02-04",
      );
      for (const cell of [3, 34]) {
        const boxes = new Map();
        for (const [i, id] of ["a", "b"].entries()) {
          const item = ctx.model.items.get(id);
          const box = rowGeometry(win, item.start, item.end, cell, i * 58 + 29);
          assert.equal(!!box.outside, type[i] === "F");
          boxes.set(id, box);
        }
        const layout = {
          ...win,
          days: win.dates,
          boxes,
          width: cell * win.dates.length,
          focus: "a",
          onlyFocus: true,
        };
        const lines = studioWires({ ...layout, edges: ctx.edges });
        assert.equal(lines.length, Number(actual));
        if (!actual) continue;
        const [line] = lines;
        assert.equal(win.dates[Math.floor(line.x / cell)], from);
        assert.equal(win.dates[Math.floor(line.u / cell)], to);
        assert.equal(line.a.y, 29);
        assert.equal(line.b.y, 87);
        // A date-jump button is not an undated task placeholder.
        for (const [id, key] of [
          ["a", "from"],
          ["b", "to"],
        ]) {
          if (!boxes.get(id).outside) continue;
          const edges = [{ ...ctx.edges[0], [key]: "" }];
          assert.deepEqual(studioWires({ ...layout, edges }), []);
        }
      }
    }
  }
});

// The direct scan is the reference for the indexed renderer.
function reference(tracks, width, i, j, x, u) {
  const middle = tracks.slice(Math.min(i, j) + 1, Math.max(i, j));
  if (!middle.length) return;
  const options = [
    x,
    u,
    (x + u) / 2,
    6,
    width - 6,
    ...middle.slice(0, 20).flatMap((o) => [o.x - 14, o.right + 14]),
  ];
  let result = x,
    best = Infinity;
  for (const n of options) {
    if (n < 4 || n > width - 4) continue;
    const hits = middle.filter((o) => n > o.x - 11 && n < o.right + 11).length;
    const cost =
      Math.abs(n - x) +
      Math.abs(n - u) +
      Math.abs(n - (x + u) / 2) * 0.1 +
      hits * width * 3;
    if (cost < best) {
      result = n;
      best = cost;
    }
  }
  return result;
}
test("跨屏依赖避让与逐行扫描一致，覆盖正反向、相邻行、密集端点和重复坐标", () => {
  const tracks = Array.from({ length: 220 }, (_, i) => ({
    x: (i % 9) * 34 + 4,
    right: ((i % 9) + 1 + (i % 4)) * 34 - 4,
  }));
  const lane = wireLanes(tracks, 800);
  for (let k = 0; k < 400; k++) {
    const i = k % 95,
      j = k < 20 ? i + k + 1 : 219 - i;
    const x = (k % 8) * 34 + 22,
      u = 405 + k / 20;
    for (const [a, b] of [
      [i, j],
      [j, i],
    ])
      assert.equal(
        lane(tracks[a], tracks[b], x, u),
        reference(tracks, 800, a, b, x, u),
      );
  }
});

test("日期分散超过 128 个候选列后仍能复用跨行统计，贴边路径与逐行核对一致", () => {
  const size = 999;
  const tracks = Array.from({ length: size }, (_, i) => {
    const x = ((i * 733) % 800) + 15;
    return { x, right: x + 18 };
  });
  let reads = 0;
  const boxes = tracks.map((box) => ({
    get x() {
      reads++;
      return box.x;
    },
    right: box.right,
  }));
  const lane = wireLanes(boxes, 860);
  for (let k = 0; k < 300; k++) {
    const i = k % 7,
      j = size - 1 - (k % 17);
    // At exactly x - 11 or right + 11 the lane clears the obstacle.
    const x = tracks[100 + k].x - 11,
      u = tracks[400 + k].right + 11;
    const actual = lane(boxes[i], boxes[j], x, u);
    if (k % 13 === 0) assert.equal(actual, reference(tracks, 860, i, j, x, u));
  }
  // Count track visits, not machine-dependent frame time.
  assert.ok(reads < 400 * size, "不应对每个新端点重复扫描全部中间行");
});
