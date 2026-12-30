import assert from "node:assert/strict";
import { rowInterval, studioWindow } from "../../src/ui/studio/studioWindow.ts";
import { studioWires } from "../../src/ui/studio/studioWires.ts";

// Hold the zoom, row order and edge topology fixed. Only the dates change.
const win = studioWindow({ first: "2027-01-04", count: 3650 }, {});
const { dates: days, first, last, position } = win;
const width = 940;
const cell = width / days.length;
assert.equal(days.length, 2608);
assert.equal(last, "2036-12-31");

function fixture(rows, spread) {
  const half = rows / 2;
  const boxes = new Map();
  const edges = [];
  const date = (i) =>
    days[
      spread
        ? Math.floor((i * days.length) / rows)
        : Math.floor(i / half) * 700 + (i % 10)
    ];
  for (let i = 0; i < rows; i++) {
    const day = date(i);
    const interval = rowInterval(win, day, day, cell);
    assert.ok(interval);
    boxes.set("t" + i, { ...interval, y: (i + 0.5) * 54 });
    if (i < half) continue;
    for (let k = 0; k < 4; k++) {
      const j = (i - half + k) % half;
      edges.push({
        id: "t" + j,
        target: "t" + i,
        from: date(j),
        to: day,
        type: "FS",
        bad: false,
        release: false,
        lag: 0,
      });
    }
  }
  return { boxes, edges, days, first, last, position, width, focus: "t0" };
}

function measure(input) {
  const expected = input.onlyFocus ? 4 : input.edges.length;
  const warm = studioWires(input);
  assert.equal(warm.length, expected);
  assert.equal(warm.filter((line) => line.lit).length, 4);
  for (const line of warm) {
    assert.equal(line.lit, line.id === input.focus);
    assert.ok(Number.isFinite(line.x) && Number.isFinite(line.u));
    assert.ok(line.lane === undefined || Number.isFinite(line.lane));
  }
  const samples = [];
  for (let round = 0; round < 3; round++) {
    const begin = process.threadCpuUsage();
    const lines = studioWires(input);
    const { user, system } = process.threadCpuUsage(begin);
    samples.push((user + system) / 1000);
    assert.equal(lines.length, expected);
  }
  return +samples.sort((a, b) => a - b)[1].toFixed(2);
}

// Run every timing before installing getters. Accessors can change V8's
// optimization of the hot loop even in later runs with ordinary objects.
const cases = [];
for (const rows of [200, 400, 800]) {
  for (const spread of [false, true]) {
    const scene = fixture(rows, spread);
    for (const onlyFocus of [false, true]) {
      const input = { ...scene, onlyFocus };
      cases.push({ rows, spread, input, medianMs: measure(input) });
    }
  }
}
const results = cases.map(({ rows, spread, input, medianMs }) => {
  const boxes = new Map(input.boxes);
  const id = "t" + rows / 2;
  const middle = boxes.get(id);
  let reads = 0;
  boxes.set(id, {
    ...middle,
    get x() {
      reads++;
      return middle.x;
    },
  });
  const lines = studioWires({ ...input, boxes });
  assert.equal(lines.length, input.onlyFocus ? 4 : rows * 2);
  return {
    rows,
    dates: spread ? "分散" : "集中",
    onlyFocus: input.onlyFocus,
    wires: lines.length,
    medianMs,
    middleXReads: reads,
  };
});
console.table(results);
