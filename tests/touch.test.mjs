import test from "node:test";
import assert from "node:assert/strict";
import { dateWindow, zoomColumn } from "../src/domain/timeline.ts";
import { startTouch } from "../src/ui/touch.ts";

function surface(t) {
  const root = new EventTarget();
  globalThis.window = root;
  globalThis.document = new EventTarget();
  t.after(() => {
    delete globalThis.window;
    delete globalThis.document;
  });
  const captures = [];
  root.contains = (el) => el === root;
  root.setPointerCapture = (id) => captures.push(id);
  const pointer = (type, pointerId, clientX) =>
    Object.assign(new Event(type), {
      pointerType: "touch",
      clientY: 200,
      pointerId,
      clientX,
    });
  const send = (...args) => root.dispatchEvent(pointer(...args));
  return { root, captures, send, pointer };
}

for (const auto of [false, true]) {
  test(`${auto ? "拖动触发自动横滚" : "横滚后再拖动"}，双指接管时锁定指间日期`, (t) => {
    const { root, captures, send, pointer } = surface(t);
    const days = dateWindow({ first: "2027-01-01", count: 31 }, {}).dates;
    // 540px viewport, 243px fixed labels and a 714px scrollable ruler.
    let scroll = auto ? 0 : 417;
    const ruler = {
      getBoundingClientRect: () => ({ left: 243 - scroll, width: 714 }),
    };
    root.querySelector = () => ruler;
    const zooms = [];
    let stopped = 0;
    startTouch(
      root,
      pointer("pointerdown", 1, auto ? 294 : 489),
      () => ({
        columns: days.length,
        pan: () => assert.fail("单指拖动任务时不应平移日期轴"),
        zoom: (dir, anchor, scale, pivot) =>
          zooms.push([days[zoomColumn(days.length, anchor)], scale, pivot]),
      }),
      undefined,
      () => stopped++,
    );
    send("pointermove", 1, 526);
    scroll = 417;
    send("pointerdown", 2, 414);
    send("pointermove", 2, 326);
    scroll = 0; // A zoom frame has already relaid out the ruler.
    send("pointermove", 2, 414);
    send("pointerup", 2, 414);
    send("pointermove", 1, 460);
    assert.deepEqual(zooms, [
      ["2027-01-27", 200 / 112, 470],
      ["2027-01-27", 1, 470],
    ]);
    assert.equal(stopped, 1);
    assert.deepEqual(captures, [1, 2]);
  });
}

test("只在中止进行中的平移或捏合时拦截一次退出，单点和已松手不拦截", (t) => {
  const { root, send, pointer } = surface(t);
  root.querySelector = () => ({
    getBoundingClientRect: () => ({ left: 0, width: 300 }),
  });
  for (const phase of ["press", "pan", "pinch", "done"]) {
    const events = [];
    const cancel = startTouch(root, pointer("pointerdown", 1, 200), () => ({
      columns: 10,
      pan: () => events.push("pan"),
      zoom: () => events.push("zoom"),
    }));
    if (phase === "pinch") send("pointerdown", 2, 250);
    if (phase !== "press") send("pointermove", 1, 160);
    if (phase === "done") send("pointerup", 1, 160);
    assert.equal(cancel(), phase === "pan" || phase === "pinch");
    send("pointermove", 1, 40);
    send("pointerup", 1, 40);
    assert.equal(cancel(), false);
    assert.deepEqual(
      events,
      phase === "press" ? [] : [phase === "pinch" ? "zoom" : "pan"],
    );
  }
});

test("单指平移沿用原列宽，双指接管按新布局缩小，取消后不再平移", (t) => {
  const { root, send, pointer } = surface(t);
  let rect = { left: 0, width: 400 };
  root.querySelector = () => ({ getBoundingClientRect: () => rect });
  const pans = [];
  const zooms = [];
  startTouch(root, pointer("pointerdown", 1, 250), () => ({
    columns: 8,
    pan: (n) => pans.push(n),
    zoom: (...args) => zooms.push(args),
  }));
  send("pointermove", 1, 200);
  rect = { left: 50, width: 200 };
  send("pointermove", 1, 150);
  send("pointerdown", 2, 250);
  send("pointermove", 2, 200);
  send("pointercancel", 1, 150);
  send("pointermove", 2, 100);
  assert.deepEqual(pans, [1, 2]);
  assert.deepEqual(zooms, [[-1, 0.75, 0.5, 200]]);
});
