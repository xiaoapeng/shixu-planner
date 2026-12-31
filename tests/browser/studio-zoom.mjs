import assert from "node:assert/strict";
import { once } from "node:events";
import { makeServer } from "../../portable/server.mjs";
import { connect } from "../../portable/sqlite.mjs";
import { sample } from "../../src/domain/sample.ts";
import { signIn } from "../session-client.mjs";

const { chromium } = await import(
  process.env.PLAYWRIGHT_MODULE || "playwright"
);
const friday = "2027-01-29",
  monday = "2027-02-01";
const now = new Date("2026-12-28T12:00:00+08:00");
const db = connect(":memory:");
assert.equal((await db.one("PRAGMA database_list")).file, "");
const server = makeServer(db);
const realNow = Date.now;
Date.now = () => now.getTime();
const errors = [];
let browser;

function example() {
  const { people } = sample();
  const project = {
    id: "zoom",
    name: "跨月交付",
    from: "2027-01-04",
    to: "2027-05-31",
    features: [],
    phases: [
      { id: "build", name: "开发", date: "2027-01-04", color: 0 },
      { id: "test", name: "联调", date: monday, color: 1 },
    ],
    marks: [
      { id: "ready", name: "提测", date: monday, color: 0 },
      { id: "follow", name: "回访", date: "2027-06-04", color: 1 },
    ],
    rootTasks: [
      {
        id: "a",
        name: "接口",
        start: friday,
        owner: "p2",
        days: 0.35,
        rate: 1,
      },
      {
        id: "b",
        name: "验收",
        start: monday,
        owner: "p2",
        days: 0.4,
        rate: 1,
        predecessors: [{ id: "a", lag: 0 }],
      },
      {
        id: "curve",
        name: "联调准备",
        start: friday,
        owner: "p2",
        days: 1,
        rate: 1,
        profile: [0.2, 0.35],
      },
      {
        id: "watch",
        name: "版本跟踪",
        start: "2027-01-04",
        owner: "p0",
        days: 100,
        rate: 1,
      },
    ],
    studio: {
      order: ["a", "b", "curve", "watch"],
      batches: [["a"], ["b"], ["curve"], ["watch"]],
      fixed: [],
    },
  };
  const other = {
    id: "support",
    name: "并行项目",
    from: monday,
    to: "2027-02-05",
    features: [],
    phases: [],
    marks: [],
    rootTasks: [
      {
        id: "ext",
        name: "外部支持",
        start: monday,
        owner: "p2",
        days: 0.1,
        rate: 1,
      },
      {
        id: "trial",
        name: "接口跟进",
        start: "",
        owner: "p1",
        days: 1,
        rate: 1,
      },
      {
        id: "next",
        name: "后续交付",
        start: "",
        owner: "p1",
        days: 1,
        rate: 1,
      },
    ],
    studio: {
      order: ["trial", "ext", "next"],
      batches: [["trial"], ["next"]],
      fixed: [],
    },
  };
  const end = {
    id: "end",
    name: "日期上限",
    from: "2099-10-01",
    to: "2099-12-31",
    features: [],
    phases: [],
    marks: [],
    rootTasks: [
      {
        id: "unassignedEnd",
        name: "待分配",
        start: "",
        owner: "",
        days: 1,
        rate: 1,
      },
      {
        id: "last",
        name: "年末交付",
        start: "2099-12-31",
        owner: "p1",
        days: 1,
        rate: 1,
      },
      {
        id: "longEnd",
        name: "跨月开发",
        start: "2099-10-15",
        owner: "p0",
        days: 56,
        rate: 1,
      },
    ],
  };
  const short = {
    id: "short",
    name: "节后交付",
    from: "2028-01-28",
    to: "2028-02-03",
    features: [],
    phases: [],
    marks: [],
    rootTasks: [
      {
        id: "single",
        name: "交付",
        start: "2028-02-03",
        owner: "p1",
        days: 1,
        rate: 1,
      },
      {
        id: "pair",
        name: "联调",
        start: "2028-02-02",
        owner: "p2",
        days: 2,
        rate: 1,
      },
    ],
    studio: {
      order: ["single", "pair"],
      batches: [["single"], ["pair"]],
      fixed: [],
    },
  };
  const fresh = {
    id: "fresh",
    name: "首次排期",
    from: "2027-01-04",
    to: "2027-02-28",
    features: [],
    phases: [],
    marks: [],
    rootTasks: [
      { id: "waiting", name: "待排", start: "", owner: "p1", days: 1, rate: 1 },
      { id: "later", name: "后续", start: "", owner: "p1", days: 1, rate: 1 },
      {
        id: "across",
        name: "跨月",
        start: "2027-01-28",
        owner: "p0",
        days: 4,
        rate: 1,
      },
    ],
  };
  return {
    people,
    calendar: { "2028-01-31": false },
    projects: [project, other, end, short, fresh],
  };
}

async function openBoard(origin, mobile = false, project = "zoom") {
  const page = await browser.newPage({
    viewport: mobile
      ? { width: 390, height: 844 }
      : { width: 1440, height: 900 },
    isMobile: mobile,
    hasTouch: mobile,
  });
  page.setDefaultTimeout(5000);
  page.on("pageerror", (e) => errors.push(e.message));
  await page.clock.setFixedTime(now);
  await signIn(page, server);
  await page.goto(origin + "/?group=demo&project=" + project);
  const entry = { name: "沉浸排期", exact: true };
  if (mobile) {
    await page.getByRole("button", { name: "排期工具", exact: true }).tap();
    await page
      .getByRole("dialog", { name: "排期工具" })
      .getByRole("button", entry)
      .tap();
  } else await page.getByRole("button", entry).click();
  const dialog = page.getByRole("dialog", entry);
  const axis = dialog.locator(".studioCalendar");
  await axis.waitFor();
  const button = (name) => dialog.getByRole("button", { name, exact: true });
  const row = (id) => dialog.locator(`[data-studio-task="${id}"]`);
  const range = () =>
    axis.evaluate((el) => {
      const { first, last, cell } = el.dataset;
      const length = (Date.parse(last) - Date.parse(first)) / 86400000 + 1;
      return { first, last, cell: Number(cell), length };
    });
  const changed = async (operation) => {
    const before = await range();
    await operation();
    await page.waitForFunction(({ first, last }) => {
      const el = document.querySelector("dialog[open] .studioCalendar");
      return el && (el.dataset.first !== first || el.dataset.last !== last);
    }, before);
    return range();
  };
  return { page, dialog, button, row, axis, range, changed };
}

// Use rendered positions, including the SVG transform. Shared but incorrect
// date labels on the task bar and capacity row must not pass this check.
async function aligned({ dialog, row }, withRest) {
  const day = (d) => dialog.locator(`[data-studio-day="${d}"]`);
  const dates = await dialog
    .locator("[data-studio-day]")
    .evaluateAll((els) => els.map((el) => el.dataset.studioDay));
  const start = dates.indexOf(friday);
  assert.ok(start >= 0, "日视图应包含一月底的前置任务");
  assert.deepEqual(
    dates.slice(start, dates.indexOf(monday) + 1),
    withRest ? [friday, "2027-01-30", "2027-01-31", monday] : [friday, monday],
  );
  const edge = dialog.locator("[data-studio-edge] .wire");
  const ports = await edge.evaluate((line) =>
    [0, line.getTotalLength()].map(
      (s) => line.getPointAtLength(s).matrixTransform(line.getScreenCTM()).x,
    ),
  );
  for (const [i, d, id, load, left] of [
    [0, friday, "a", 0.2, 0.45],
    [1, monday, "b", 0.35, 0.15],
  ]) {
    const slot = await day(d).boundingBox();
    const inside = (x) => x >= slot.x && x < slot.x + slot.width;
    const balance = await dialog
      .locator(`.studioBalance [title="${d} 剩余 ${left} 人日"]`)
      .boundingBox();
    assert.ok(Math.abs(balance.x - slot.x) < 1, d + " 跨项目余量应对齐日期");
    assert.ok(inside(ports[i]), d + " 依赖端点应在真实日期内");
    for (const cell of [
      row(id).locator(".studioBar"),
      row("curve").locator(`.studioBar [title="${d} · ${load} 人日"]`),
    ]) {
      const bounds = await cell.boundingBox();
      assert.ok(
        inside(bounds.x + bounds.width / 2),
        d + " 任务投入应与日期对齐",
      );
    }
  }
  const column = await day(monday).boundingBox();
  const phase = await dialog
    .locator('.studioPhases [title^="联调"]')
    .boundingBox();
  const mark = await dialog
    .locator('.studioMarks [title*="提测"]')
    .boundingBox();
  assert.ok(Math.abs(phase.x - column.x) < 1, "二月阶段从 2/1 开始");
  assert.ok(
    Math.abs(mark.x - column.x) < 1 ||
      Math.abs(mark.x + mark.width - column.x - column.width) < 1,
    "跨月里程碑标在 2/1 列",
  );
}

async function escapePan(
  { page, dialog, axis, row, button, range, changed },
  touch,
) {
  await row("curve").locator(".studioRank").press("ArrowDown");
  await row("watch").locator(".studioName").click();
  await button("日").click();
  const date = dialog.getByLabel("批次起点");
  await date.fill("2027-02-16");
  const rect = await axis.locator("[data-studio-day]").last().boundingBox();
  const x = rect.x + rect.width / 2,
    y = rect.y + rect.height / 2;
  const down = async () => {
    if (touch) return touch("Start", [x, y]);
    await page.mouse.move(x, y);
    await page.mouse.down();
  };
  const move = (n) =>
    touch
      ? touch("Move", [x - n * rect.width, y])
      : page.mouse.move(x - n * rect.width, y, { steps: 3 });
  const up = () => (touch ? touch("End") : page.mouse.up());
  const settle = () =>
    page.evaluate(
      () =>
        new Promise((done) =>
          requestAnimationFrame(() => requestAnimationFrame(done)),
        ),
    );
  await down();
  await changed(() => move(1));
  await page.keyboard.press("Escape");
  await settle();
  assert.ok(await dialog.isVisible());
  assert.ok(await button("继续编辑").isHidden());
  const stopped = await range();
  await move(2);
  await move(3);
  await up();
  await settle();
  assert.equal(await dialog.locator(".studioPanel").count(), 0);
  assert.deepEqual(await range(), stopped, "Esc 后继续移动或松开不再平移");
  assert.equal(await date.inputValue(), "2027-02-16");
  assert.equal(await row("curve").locator(".studioRank").innerText(), "04");
  await button("撤销").click();
  assert.ok(await button("预览更改").isDisabled());

  // A press without any movement must not consume Escape.
  await down();
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  await up();
}

async function previewDuringDrag({ page, dialog, button, row, range }) {
  await row("curve").locator(".studioRank").press("ArrowDown");
  await row("a").locator(".studioName").click();
  await button("日").click();
  const bar = await row("a").locator(".studioBar").boundingBox();
  const x = bar.x + bar.width / 2,
    y = bar.y + bar.height / 2;
  const { cell } = await range();
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x - cell, y, { steps: 4 });
  await dialog.locator("[data-gesture-active]").waitFor();
  await button("预览更改").press("Enter");
  const panel = dialog.locator(".studioPanel.changes");
  const before = await panel.innerText();
  assert.match(before, /0 个执行项有改动，2 项调整优先级/);
  await page.mouse.move(x - 2 * cell, y, { steps: 3 });
  await page.mouse.up();
  await page.evaluate(
    () =>
      new Promise((done) =>
        requestAnimationFrame(() => requestAnimationFrame(done)),
      ),
  );
  assert.ok(await panel.isVisible());
  assert.equal(await panel.innerText(), before, "打开预览后松手不应追加改期");
  await page.keyboard.press("Escape");
  await button("撤销").click();
  assert.equal(await row("curve").locator(".studioRank").innerText(), "03");
  assert.ok(await button("撤销").isDisabled());
  assert.ok(await button("预览更改").isDisabled());
}

async function foldDuringDrag({ page, dialog, button, row }, order) {
  await row("a").locator(".studioName").click();
  await button("单项操作").click();
  await button("和下方任务合并，共 2 项").click();
  const rank = (id) => row(id).locator(".studioRank").boundingBox();
  const drag = async (source, target) => {
    const a = await rank(source),
      b = await rank(target);
    await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 4 });
    await dialog.locator("[data-gesture-active]").waitFor();
  };
  await drag("b", "curve");
  await button("折叠A批").press("Enter");
  await button("展开A批").waitFor();
  await page.mouse.up();
  assert.equal(await dialog.locator("[data-gesture-active]").count(), 0);
  assert.deepEqual(await order(), ["a", "curve", "watch"]);
  await drag("curve", "watch");
  await page.mouse.up();
  assert.deepEqual(await order(), ["a", "watch", "curve"]);
  await button("撤销").click();
  await button("撤销").click();
  assert.deepEqual(await order(), ["a", "b", "curve", "watch"]);
  assert.ok(await button("预览更改").isDisabled());
}

async function desktop(origin) {
  const board = await openBoard(origin);
  const { page, dialog, button, row, axis, range, changed } = board;
  const order = () =>
    dialog
      .locator("[data-studio-task]")
      .evaluateAll((rows) => rows.map((el) => el.dataset.studioTask));
  const date = dialog.getByLabel("批次起点");
  const rest = dialog.getByRole("checkbox", { name: /休息日/ });
  const january = await range();
  assert.equal(january.last, "2027-01-31");
  await changed(() => axis.press("ArrowRight"));
  const returned = await changed(() => axis.press("ArrowLeft"));
  assert.deepEqual(returned, january, "往返平移不能截掉月末的休息日");
  // Zoom around a different date from the keyboard-focused task. Its bar
  // becomes a date link outside the window and comes back on zoom-out.
  const task = row("a");
  const hasFocus = (selector) =>
    task.locator(selector).evaluate((el) => el === document.activeElement);
  const early = axis.locator('[data-studio-day="2027-01-04"]');
  await task.locator(".studioName").click();
  await task.locator(".studioOwner").focus();
  await page.keyboard.press("Tab");
  assert.ok(await hasFocus(".studioBar"));
  await wheel("Control", -100, early);
  assert.ok(
    await hasFocus(".studioOutside"),
    "缩放后焦点应跟随同一任务的日期箭头",
  );
  await wheel("Meta", 100, early);
  assert.ok(await hasFocus(".studioBar"), "任务回到可见范围时应聚焦原任务条");
  await page.keyboard.press("Tab");
  assert.ok(await hasFocus(".studioPin"));
  const due = axis.locator(`[data-studio-day="${friday}"]`);
  await wheel("Control", 100, due);
  await aimAt(due);
  await page.keyboard.down("Control");
  await changed(() => page.mouse.wheel(0, 100));
  await page.keyboard.up("Control");
  assert.ok(await task.locator(".studioPin").isHidden());
  assert.ok(await hasFocus(".studioBar"), "概览隐藏连线按钮时应聚焦同一任务条");
  await changed(() => page.keyboard.press("Enter"));
  assert.ok(await due.isVisible());
  assert.equal(await date.inputValue(), friday);
  assert.ok(await button("预览更改").isDisabled());
  await button("下月").click();
  await button("上月").click();
  assert.deepEqual(await range(), january);
  // At 1440px each January column has fractional width. Target the first
  // whole pixel inside a late column, where rounding per cell adds up.
  await row("a").locator(".studioName").click();
  await rest.check();
  const jan26 = await axis
    .locator('[data-studio-day="2027-01-26"]')
    .boundingBox();
  const edge = Math.ceil(jan26.x);
  await page.mouse.click(edge, jan26.y + jan26.height / 2);
  const clicked = await date.inputValue();
  assert.equal(clicked, "2027-01-26");
  await date.fill(friday);
  const handle = await row("a").locator(".studioHandle").boundingBox();
  const mid = handle.y + handle.height / 2;
  await page.mouse.move(handle.x + handle.width / 2, mid);
  await page.mouse.down();
  await page.mouse.move(edge, mid, { steps: 6 });
  await page.mouse.up();
  assert.equal(
    await date.inputValue(),
    clicked,
    "列边缘拖动应与点击日期尺一致",
  );
  await button("撤销").click();
  // Browser hit testing near a fractional edge can differ from comparing
  // the raw pointer coordinate with the column's DOMRect.
  const late = await axis
    .locator('[data-studio-day="2027-01-23"]')
    .boundingBox();
  const clickEdge = () =>
    page.mouse.click(Math.floor(late.x), late.y + late.height / 2);
  await clickEdge();
  const beforeZoom = await date.inputValue();
  await changed(() => page.mouse.wheel(0, -90));
  await clickEdge();
  assert.equal(
    await date.inputValue(),
    beforeZoom,
    "滚轮缩放后同一像素仍选中原日期",
  );
  await date.fill(friday);
  await rest.uncheck();
  // Leave exactly one undoable step, then verify all view operations together.
  await row("curve").locator(".studioRank").press("ArrowDown");
  const reordered = ["a", "b", "watch", "curve"];
  assert.deepEqual(await order(), reordered);
  await row("a").locator(".studioName").click();
  assert.equal(await date.inputValue(), friday);
  await button("日").click();
  const day = await range();
  await aligned(board, false);
  await rest.check();
  await aligned(board, true);
  await rest.uncheck();
  const week = await changed(() => button("周").click());
  const overlays = [
    dialog.locator(`.studioBalance [title^="${friday}"]`),
    dialog.locator("[data-studio-edge] .hit"),
  ];
  for (const target of overlays) {
    const beforePan = await range();
    const delta = Math.round(beforePan.cell * 2.25);
    const third = await axis
      .locator("[data-studio-day]")
      .nth(2)
      .getAttribute("data-studio-day");
    await aimAt(target);
    const panned = await changed(() => page.mouse.wheel(delta, 0));
    assert.equal(panned.first, third, "横滚按日期列宽平移两列");
    await aimAt(target);
    await page.keyboard.down("Shift");
    const back = await changed(() => page.mouse.wheel(0, -delta));
    await page.keyboard.up("Shift");
    assert.deepEqual(back, beforePan, "Shift 滚轮原路返回");
    assert.ok(
      await target.evaluate((el) =>
        el.dispatchEvent(
          new WheelEvent("wheel", {
            deltaY: 90,
            bubbles: true,
            cancelable: true,
          }),
        ),
      ),
      "余量与连线上的普通纵向滚动应交给浏览器",
    );
  }
  // Offset the dates only after checking pan. Both ends of the wire
  // must be in view for the return gesture to hit the same wire.
  await changed(() => axis.press("Shift+ArrowRight"));
  for (const target of overlays) {
    await wheel("Control", -100, target);
    await wheel("Meta", 100, target);
  }
  const month = await changed(() => button("月").click());
  const global = await changed(() => button("全局").click());
  assert.ok(day.length < week.length && week.length < month.length);
  assert.ok(month.length < global.length);
  assert.ok(global.first <= "2027-01-04" && global.last >= "2027-06-04");
  assert.ok(await button("缩小时间轴").isDisabled());
  const follow = axis.locator('.studioMarks [title*="回访"] button');
  await follow.click();
  const detail = dialog.locator(".studioScaleDetail");
  await detail.waitFor();
  assert.match(await detail.innerText(), /回访 · 2027-06-04/);
  await page.keyboard.press("Escape");
  await detail.waitFor({ state: "hidden" });
  assert.ok(await dialog.isVisible());
  assert.equal(await dialog.locator(".studioPanel").count(), 0);
  const plus = await changed(() => button("放大时间轴").click());
  assert.ok(plus.cell > global.cell);
  const minus = await changed(() => button("缩小时间轴").click());
  assert.ok(minus.cell < plus.cell);

  // Compressed dates and the minimum remaining capacity use the same
  // intervals. Clicking the minimum must reveal its day without placing work.
  await button("全局").click();
  const low = dialog.locator(`[data-studio-balance="${monday}"]`);
  const title = await low.getAttribute("title");
  assert.match(title, /2027-02-01 最低余量 0\.15 人日/);
  const tick = axis.locator(`[data-studio-zoom="${title.slice(0, 10)}"]`);
  const tickBox = await tick.boundingBox();
  const lowBox = await low.boundingBox();
  assert.ok(Math.abs(tickBox.x - lowBox.x) < 1);
  assert.ok(Math.abs(tickBox.width - lowBox.width) < 1);
  await low.click();
  await dialog.locator(`[data-studio-day="${monday}"]`).waitFor();
  assert.equal(await date.inputValue(), friday);
  await button("全局").click();
  await low.press("Enter");
  const focusedDay = () =>
    page.evaluate(() => document.activeElement?.dataset.studioDay);
  assert.equal(
    await focusedDay(),
    monday,
    "余量放大后应聚焦缺口或余量最低的日期",
  );
  await page.keyboard.press("Tab");
  assert.equal(await focusedDay(), "2027-02-02", "应能从对应日期继续浏览");
  assert.equal(await date.inputValue(), friday);

  await button("全局").click();
  await button("日").click();
  await axis.focus();
  const zoomed = await changed(() => page.keyboard.press("Shift+Equal"));
  assert.ok(zoomed.cell > day.cell);
  const wider = await changed(() => page.keyboard.press("-"));
  assert.ok(wider.cell < zoomed.cell);
  const next = await changed(() => page.keyboard.press("ArrowRight"));
  assert.ok(next.first > wider.first && next.first <= wider.last);
  const previous = await changed(() => page.keyboard.press("ArrowLeft"));
  assert.equal(previous.first, wider.first);
  assert.equal(previous.last, wider.last);
  async function aimAt(target) {
    const [pointer, y] = await target.evaluate((el) => {
      if (el.matches(".hit")) {
        // The SVG bounding box centre can be empty or covered by a task.
        for (let i = 2; i < el.getTotalLength(); i++) {
          const p = el.getPointAtLength(i).matrixTransform(el.getScreenCTM());
          const x = Math.floor(p.x),
            y = Math.floor(p.y);
          if (document.elementFromPoint(x, y) === el) return [x, y];
        }
        throw new Error("未找到可指向的依赖连线");
      }
      const box = el.getBoundingClientRect();
      return [box.x + box.width / 2, box.y + box.height / 2];
    });
    await page.mouse.move(pointer, y);
    return pointer;
  }
  async function wheel(key, delta, target) {
    const pointer = await aimAt(target);
    const under = () =>
      axis.locator("[data-studio-day]").evaluateAll(
        (days, x) =>
          days.find((d) => {
            const r = d.getBoundingClientRect();
            return r.left <= x && x < r.right;
          })?.dataset.studioDay,
        pointer,
      );
    const before = await under();
    assert.ok(before);
    await page.keyboard.down(key);
    const after = await changed(() => page.mouse.wheel(0, delta));
    await page.keyboard.up(key);
    assert.equal(await under(), before, key + " 滚轮围绕指针缩放");
    return after;
  }
  const bar = row("b").locator(".studioBar");
  const closer = await wheel("Control", -100, bar);
  assert.ok(closer.cell > previous.cell);
  const farther = await wheel("Meta", 100, bar);
  assert.ok(farther.cell < closer.cell);
  await aligned(board, false);
  assert.equal(await date.inputValue(), friday);
  await axis.locator('[data-studio-day="2027-01-28"]').click();
  assert.equal(await date.inputValue(), "2027-01-28", "短按日期仍可选择起点");
  await date.fill("2027-01-27");
  const header = await axis.locator(".studioMarks").boundingBox();
  const x = header.x + header.width * 0.82;
  const y = header.y + header.height / 2;
  assert.equal(
    await page.evaluate(
      ([x, y]) => document.elementFromPoint(x, y)?.matches(".studioMarks"),
      [x, y],
    ),
    true,
    "拖动从刻度空白处开始",
  );
  const shifted = await changed(async () => {
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x - farther.cell * 3, y, { steps: 8 });
    await page.mouse.up();
  });
  assert.equal(shifted.first, monday, "拖动三列从一月连续平移到二月");
  assert.equal(
    await dialog.locator("[data-studio-edge]").count(),
    0,
    "窗口外的前置不可指向月初",
  );
  const reset = await changed(() => page.mouse.dblclick(x, y));
  assert.deepEqual(reset, global);
  assert.equal(
    await date.inputValue(),
    "2027-01-27",
    "平移、复位应保留手填起点",
  );
  assert.deepEqual(await order(), reordered);
  assert.equal(await dialog.locator(".studioPanel").count(), 0);
  assert.ok(await button("撤销").isEnabled());
  await button("撤销").click();
  assert.deepEqual(await order(), ["a", "b", "curve", "watch"]);
  assert.ok(await button("撤销").isDisabled());
  assert.ok(await button("预览更改").isDisabled());

  // Deliberately drag one working day over the month boundary. This checks
  // hit-testing after zoom as well as the calendar used to draw the chart.
  const curve = row("curve");
  await curve.locator(".studioName").click();
  await button("日").click();
  const from = await axis
    .locator(`[data-studio-day="${friday}"]`)
    .boundingBox();
  const to = await axis.locator(`[data-studio-day="${monday}"]`).boundingBox();
  const track = await curve.locator(".studioBar").boundingBox();
  const center = track.y + track.height / 2;
  const dragCurve = async () => {
    await page.mouse.move(from.x + from.width / 2, center);
    await page.mouse.down();
    await page.mouse.move(to.x + to.width / 2, center, { steps: 8 });
    await dialog.locator("[data-gesture-active]").waitFor();
  };
  await dragCurve();
  await page.mouse.up();
  assert.match(
    await curve.locator(".studioName").getAttribute("title"),
    /2027-02-01 至 2027-02-03/,
  );
  await button("撤销").click();
  assert.ok(await button("预览更改").isDisabled());
  assert.match(
    await curve.locator(".studioName").getAttribute("title"),
    /2027-01-29 至 2027-02-02/,
  );
  await dragCurve();
  await date.press("Backspace");
  assert.equal(await date.inputValue(), "");
  assert.ok(await button("整体平移").isDisabled());
  await page.mouse.up();
  assert.equal(await date.inputValue(), "", "拖动中清空起点后松手不能改期");
  assert.match(
    await curve.locator(".studioName").getAttribute("title"),
    /2027-01-29 至 2027-02-02/,
  );
  assert.ok(await button("预览更改").isDisabled());
  await foldDuringDrag(board, order);
  await previewDuringDrag(board);
  await escapePan(board);
  await page.close();
}

async function changeColumnsDuringDrag(origin) {
  const { page, dialog, row, axis, button } = await openBoard(
    origin,
    false,
    "support",
  );
  await page.setViewportSize({ width: 920, height: 820 });
  await page.waitForFunction(
    () => document.querySelector(".studioCalendar")?.dataset.cell === "34",
  );
  const rest = dialog.getByLabel("休息日");
  const bar = row("ext").locator(".studioBar");
  const label = () => bar.getAttribute("title");
  const title = await label();
  const initial = await axis.getAttribute("data-cell");
  const src = await bar.boundingBox();
  const target = await axis
    .locator('[data-studio-day="2027-02-08"]')
    .boundingBox();
  const y = src.y + src.height / 2,
    x = target.x + target.width / 2;
  await page.mouse.move(src.x + src.width / 2, y);
  await page.mouse.down();
  await page.mouse.move(x, y, { steps: 6 });
  await dialog.locator("[data-gesture-active]").waitFor();
  await rest.press("Space");
  await axis.locator('[data-studio-day="2027-02-06"]').waitFor();
  assert.equal(
    await axis.getAttribute("data-cell"),
    initial,
    "切换休息日后列宽相同",
  );
  assert.equal(await dialog.locator("[data-gesture-active]").count(), 0);
  await page.mouse.move(x + 1, y);
  await page.mouse.up();
  assert.equal(await label(), title);
  assert.ok(await button("预览更改").isDisabled());
  await page.close();
}

async function dragAcrossMonth(origin) {
  const { page, dialog, button, row, axis } = await openBoard(origin);
  await dialog.getByLabel("休息日").check();
  const bar = row("a").locator(".studioBar");
  const src = await bar.boundingBox();
  const sat = await axis
    .locator('[data-studio-day="2027-01-30"]')
    .boundingBox();
  const y = src.y + src.height / 2;
  for (const cancel of [true, false]) {
    await page.mouse.move(src.x + src.width / 2, y);
    await page.mouse.down();
    await page.mouse.move(sat.x + sat.width / 2, y, { steps: 5 });
    // A weekend drop shifts this single-day task to February. The January
    // bar is replaced by its date-jump button before pointerup.
    await bar.waitFor({ state: "detached" });
    if (cancel) await page.keyboard.press("Escape");
    await page.mouse.up();
    await bar.waitFor();
    assert.equal(await button("预览更改").isEnabled(), !cancel);
    assert.ok(
      (await bar.getAttribute("title")).includes(cancel ? friday : monday),
    );
  }
  await button("撤销").click();
  assert.ok(await button("预览更改").isDisabled());
  await page.close();
}

async function dragOutside(origin) {
  const { page, dialog, axis, row, range, button } = await openBoard(
    origin,
    false,
    "support",
  );
  const trial = row("trial");
  // This Mon–Fri window has no rest days, so toggling weekends must not
  // change how a drag maps to dates. Use the actual column under each end.
  const ext = row("ext");
  await ext.locator(".studioName").click();
  await button("全局").click();
  for (const showRest of [true, false]) {
    await dialog.getByLabel("休息日").setChecked(showRest);
    const day = await axis
      .locator(`[data-studio-day="${monday}"]`)
      .boundingBox();
    const bar = await ext.locator(".studioBar").boundingBox();
    const drag = async (from, to) => {
      const y = bar.y + bar.height / 2;
      await page.mouse.move(day.x + from * day.width, y);
      await page.mouse.down();
      await page.mouse.move(day.x + to * day.width, y, { steps: 6 });
      await page.mouse.up();
    };
    await drag(0.2, 0.8);
    assert.ok(await button("预览更改").isDisabled(), "同格内拖动不改期");
    await drag(0.8, 1.2);
    assert.match(
      await ext.locator(".studioBar").getAttribute("title"),
      /2027-02-02/,
    );
    await button("撤销").click();
  }
  // The preview extends the global range past the project end. Keep that
  // range while dragging back, until the user releases the pointer.
  for (const [handle, target] of [
    [".studioHandle", "2027-02-05"],
    [".studioBar.ghost", "2027-02-09"],
  ]) {
    await trial.locator(".studioName").click();
    await dialog.getByLabel("批次起点").fill("2027-02-11");
    await button("全局").click();
    await trial.locator(".studioBar.ghost").waitFor();
    const before = await range();
    assert.equal(before.last, "2027-02-11");
    const day = await axis
      .locator(`[data-studio-day="${target}"]`)
      .boundingBox();
    const src = await trial.locator(handle).boundingBox();
    const x = day.x + day.width / 2,
      y = src.y + src.height / 2;
    await page.mouse.move(src.x + src.width / 2, y);
    await page.mouse.down();
    await page.mouse.move(x, y, { steps: 8 });
    await page.evaluate(() => new Promise(requestAnimationFrame));
    assert.deepEqual(await range(), before, "拖动虚线期间不得重新适配全局范围");
    assert.equal(
      await page.evaluate(
        ([x, y]) =>
          document.elementFromPoint(x, y)?.closest("[data-studio-day]")?.dataset
            .studioDay,
        [x, day.y + day.height / 2],
      ),
      target,
    );
    await page.mouse.up();
    const title = await trial
      .locator(".studioBar:not(.ghost)")
      .getAttribute("title");
    assert.ok(title.includes(target), "应按松手时指针下的日期落位");
    await button("撤销").click();
    assert.ok(await button("预览更改").isDisabled());
  }
  // A resized plot no longer has the pointer-down date coordinates.
  await trial.locator(".studioName").click();
  await button("全局").click();
  const handle = await trial.locator(".studioHandle").boundingBox();
  const last = await axis.locator("[data-studio-day]").last().boundingBox();
  const y = handle.y + handle.height / 2;
  await page.mouse.move(handle.x + handle.width / 2, y);
  await page.mouse.down();
  await page.mouse.move(last.x + last.width / 2, y, { steps: 4 });
  const active = dialog.locator("[data-gesture-active]");
  await active.waitFor();
  await page.setViewportSize({ width: 1024, height: 800 });
  await active.waitFor({ state: "detached" });
  await page.mouse.move(945, y);
  await page.mouse.up();
  assert.ok(await button("预览更改").isDisabled(), "窗口缩放应取消在途拖动");
  // The global view already includes the March ghost. The next batch must
  // still use March as its origin even without a visible jump to that month.
  await dialog.getByLabel("批次起点").fill("2027-03-12");
  await button("全局").click();
  await button("确认落位").click();
  await row("next").locator(".studioName").click();
  assert.equal(await dialog.getByLabel("批次起点").inputValue(), "2027-03-01");
  await button("撤销").click();
  assert.equal(await dialog.getByLabel("批次起点").inputValue(), "2027-02-02");
  await button("重做").click();
  assert.equal(await dialog.getByLabel("批次起点").inputValue(), "2027-03-01");
  await trial.locator(".studioName").click();
  await dialog.getByLabel("批次起点").fill("2027-02-03");
  await button("整体平移").click();
  await row("next").locator(".studioName").click();
  assert.equal(await dialog.getByLabel("批次起点").inputValue(), "2027-02-02");
  await button("撤销").click();
  assert.equal(await dialog.getByLabel("批次起点").inputValue(), "2027-03-01");
  await button("撤销").click();
  assert.equal(await dialog.getByLabel("批次起点").inputValue(), "2027-02-02");
  await page.close();
}

async function phone(origin, atBoundary = false) {
  const board = await openBoard(origin, true);
  const { page, dialog, axis, row, range, button, changed } = board;
  const cdp = await page.context().newCDPSession(page);
  const touch = (type, ...points) =>
    cdp.send("Input.dispatchTouchEvent", {
      type: "touch" + type,
      touchPoints: points.map(([x, y], i) => ({ x, y, id: i + 1 })),
    });
  const frame = () => page.evaluate(() => new Promise(requestAnimationFrame));
  if (atBoundary) {
    await page.setViewportSize({ width: 510, height: 844 });
    await frame();
  }
  await row("watch").locator(".studioName").tap();
  const date = dialog.getByLabel("批次起点");
  const start = await date.inputValue();
  assert.equal(start, "2027-01-04");
  const label = await dialog
    .locator(".studioHead .studioLabelHead")
    .boundingBox();
  const viewport = dialog.locator(".studioView");
  const view = await viewport.boundingBox();
  // After a 1.5x pinch, seven visible columns become five. The gesture
  // centre sits on the first rounded edge of the new five-column ruler.
  const x = Math.round(
    label.x +
      label.width +
      (view.width - label.width) * (atBoundary ? 1 / 5 : 0.53),
  );
  const stretch = async (y, radii) => {
    await touch("Start", [x - radii[0], y], [x + radii[0], y]);
    for (const r of radii.slice(1)) {
      await frame();
      await touch("Move", [x - r, y], [x + r, y]);
    }
    await frame();
  };
  const pinch = async (y, radii) => {
    await stretch(y, radii);
    await touch("End");
    await frame();
  };
  const header = await axis.boundingBox();
  const middleDay = (at = x) =>
    page.evaluate(
      ([x, y]) =>
        document.elementFromPoint(x, y)?.closest("[data-studio-day]")?.dataset
          .studioDay,
      [at, header.y + header.height - 14],
    );
  // A pinch that returns to its initial distance must also restore the
  // horizontal scroll offset, even with an off-centre pivot.
  const anchor = "2027-01-14";
  await axis.locator(`[data-studio-day="${anchor}"]`).evaluate((el, x) => {
    const rect = el.getBoundingClientRect();
    el.closest(".studioView").scrollLeft += rect.x + rect.width / 2 - x;
  }, x);
  await frame();
  const scroll = () => viewport.evaluate((el) => el.scrollLeft);
  const offset = await scroll();
  assert.ok(offset > 0);
  assert.equal(await middleDay(), anchor);
  const initial = await range();
  const top = header.y + header.height - 14;
  await stretch(top, [30, 37, 45]);
  assert.ok((await range()).cell > initial.cell);
  assert.equal(await middleDay(), anchor);
  await touch("Move", [x - 30, top], [x + 30, top]);
  await frame();
  await touch("End");
  await frame();
  assert.deepEqual(await range(), initial);
  assert.equal(await scroll(), offset, "双指间距还原时应回到原滚动位置");
  assert.equal(await middleDay(), anchor);
  if (atBoundary) {
    assert.equal(await date.inputValue(), start);
    assert.ok(await button("预览更改").isDisabled());
    await dialog.getByLabel("休息日").check();
    for (const [width, height] of [
      [390, 844],
      [568, 320],
    ]) {
      await page.setViewportSize({ width, height });
      await frame();
      await axis.locator("[data-studio-day]").last().focus();
      for (let i = 0; i < 10; i++) {
        await page.keyboard.press("Shift+Tab");
        const visible = await viewport.evaluate((el) => {
          const left = el
            .querySelector(".studioLabelHead")
            .getBoundingClientRect().right;
          const a = document.activeElement;
          const box = a.getBoundingClientRect();
          return (
            !!a.dataset.studioDay &&
            box.left >= left &&
            box.right <= el.getBoundingClientRect().right
          );
        });
        assert.ok(visible, "反向浏览时日期应完整显示在固定栏右侧");
      }
    }
    assert.equal(await date.inputValue(), start);
    await page.close();
    return;
  }
  const panned = await changed(async () => {
    await touch("Start", [x + 25, top]);
    await touch("Move", [x, top]);
    await touch("Move", [x - 25, top]);
  });
  assert.ok(panned.first > initial.first, "单指横滑应平移日期");
  await touch("Move", [x + 25, top]);
  await touch("End");
  await frame();
  assert.deepEqual(await range(), initial, "平移原路返回应还原窗口");
  assert.equal(await scroll(), offset, "平移原路返回应还原横向滚动位置");
  const magnified = await changed(() => pinch(top, [17, 27, 38, 49]));
  assert.ok(magnified.cell > initial.cell, "双指张开应放大看板");
  assert.equal(await middleDay(), anchor, "双指中点应保持同一日期");
  const track = await row("watch").locator(".studioBar").boundingBox();
  const y = track.y + track.height / 2;
  // Start the first contact on a draggable bar. The second contact must
  // cancel any in-progress edit, even if the date scale changes underneath.
  assert.ok(
    await page.evaluate(
      ([x, y]) =>
        !!document.elementFromPoint(x, y)?.closest(".studioBar.canMove"),
      [x - 45, y],
    ),
  );
  const reduced = await changed(() => pinch(y, [45, 36, 26, 19]));
  assert.ok(reduced.cell < magnified.cell, "任务条上捏合应缩小看板");
  // Add the second finger only after a real handle drag has started.
  await button("日").tap();
  const fine = await range();
  const handle = await row("watch")
    .locator(".studioHandle.canMove")
    .boundingBox();
  const middle = handle.y + handle.height / 2;
  const held = [x + 12, middle];
  const destination = await middleDay(held[0]);
  assert.ok(destination && destination !== start, "拖动手柄须指向另一天");
  await touch("Start", [handle.x + handle.width / 2, middle]);
  await touch("Move", [x - 45, middle]);
  await touch("Move", held);
  await dialog.locator(".studioRow.sliding").waitFor();
  await touch("Start", held, [x - 17, middle]);
  await touch("Move", held, [x - 60, middle]);
  await touch("End");
  await frame();
  assert.ok((await range()).cell > fine.cell, "第二指接管拖动后应能缩放");
  assert.equal(await page.evaluate(() => visualViewport.scale), 1);
  assert.equal(await date.inputValue(), start);
  assert.equal(
    await dialog.locator(".studioPanel, .studioRow.sliding").count(),
    0,
  );
  assert.ok(await button("撤销").isDisabled());
  assert.ok(await button("预览更改").isDisabled());
  await button("日").tap();
  await touch("Start", [handle.x + handle.width / 2, middle]);
  await touch("Move", held);
  await dialog.locator(".studioRow.sliding").waitFor();
  await page.setViewportSize({ width: 844, height: 390 });
  await dialog.locator("[data-gesture-active]").waitFor({ state: "detached" });
  await touch("End");
  await frame();
  assert.equal(await date.inputValue(), start, "旋转屏幕后应保留批次起点");
  assert.ok(await button("撤销").isDisabled());
  assert.ok(await button("预览更改").isDisabled());
  await button("全局").tap();
  for (const surface of [".studioMarks", ".studioPhases"]) {
    const label = axis.locator(surface + " .studioScaleLabel").first();
    const panel = dialog.locator(".studioScaleDetail");
    await label.tap();
    await panel.waitFor();
    for (const [width, height] of [
      [390, 844],
      [844, 390],
    ]) {
      await page.setViewportSize({ width, height });
      await frame();
      await frame();
      const box = await panel.boundingBox();
      assert.ok(box && box.x >= 0 && box.x + box.width <= width, surface);
      assert.ok(box.y >= 0 && box.y + box.height <= height, surface);
    }
    await page.keyboard.press("Escape");
    await panel.waitFor({ state: "hidden" });
    assert.ok(await dialog.isVisible());
  }
  await escapePan(board, touch);
  await page.close();
}

async function keepDailyEditing(origin) {
  const { page, dialog, row, button } = await openBoard(origin, true, "short");
  const start = dialog.getByLabel("批次起点");
  await dialog.getByLabel("排期月份").fill("2028-02");
  const single = row("single");
  await single.locator(".studioOwner").focus();
  const bar = single.locator(".studioBar");
  await bar.evaluate((el) => {
    const view = el.closest(".studioView");
    const edge = view
      .querySelector(".studioLabelHead")
      .getBoundingClientRect().right;
    view.scrollLeft += el.getBoundingClientRect().right - edge - 1;
  });
  await page.keyboard.press("Tab");
  assert.ok(
    await bar.evaluate((el) => {
      const view = el.closest(".studioView");
      const edge = view
        .querySelector(".studioLabelHead")
        .getBoundingClientRect().right;
      const rect = el.getBoundingClientRect();
      return (
        el === document.activeElement &&
        rect.left >= edge &&
        rect.right <= view.getBoundingClientRect().right
      );
    }),
    "从负责人跳转到任务条时，不应被固定栏遮挡",
  );
  // The first step either moves the entire bar offscreen or extends only
  // its end. Both add a fifth working column to a four-column mobile plot.
  for (const [id, dates] of [
    ["single", ["2028-02-04", "2028-02-07"]],
    ["pair", ["2028-02-03", "2028-02-04"]],
  ]) {
    for (const selector of [".studioBar", ".studioHandle"]) {
      await row(id).locator(".studioName").tap();
      await button("全局").tap();
      const target = row(id).locator(selector);
      await target.focus();
      for (const date of dates) {
        await page.keyboard.press("ArrowRight");
        assert.equal(await start.inputValue(), date);
        assert.equal(await dialog.locator(".studioOverview").count(), 0);
        assert.ok(await target.evaluate((el) => el === document.activeElement));
      }
      await button("撤销").tap();
      await button("撤销").tap();
      assert.ok(await button("预览更改").isDisabled());
    }
  }
  await page.close();
}

async function protectedDates(origin, mode, updateCalendar) {
  const { page, dialog, button, row, axis } = await openBoard(
    origin,
    false,
    "support",
  );
  if (mode === "readonly") {
    await button("退出沉浸排期").click();
    await page.route("**/api/plan", async (route) => {
      const response = await route.fetch();
      const json = await response.json();
      if (json.me) Object.assign(json.me, { manager: false, projects: [] });
      await route.fulfill({ response, json });
    });
    await page.reload();
    await page.getByRole("button", { name: "沉浸排期", exact: true }).click();
  }
  if (mode === "stale")
    await row("ext").locator(".studioRank").press("ArrowDown");
  await row("trial").locator(".studioName").click();
  const start = dialog.getByLabel("批次起点");
  if (mode !== "readonly") await start.fill("2027-02-04");
  const before = await start.inputValue();
  await button("月").click();
  if (mode === "stale") {
    await updateCalendar();
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await button("核对新版本").waitFor();
  }
  if (mode === "link") {
    await button("连依赖").click();
    assert.equal(await start.count(), 0);
  } else assert.ok(await start.isDisabled());
  const tick = axis.locator("[data-studio-zoom]").last();
  const target = await tick.getAttribute("data-studio-zoom");
  assert.notEqual(before, target);
  await tick.press("Enter");
  const day = axis.locator(`[data-studio-day="${target}"]`);
  await day.press("Enter");
  if (mode === "link") await button("取消连线").click();
  assert.equal(await start.inputValue(), before);
  if (mode === "stale") {
    await button("核对新版本").click();
    await button("重算并核对").click();
  }
  await row("next").locator(".studioName").click();
  await row("trial").locator(".studioName").click();
  assert.equal(await start.inputValue(), before);
  assert.equal(await button("预览更改").isDisabled(), mode !== "stale");
  await page.close();
}

async function restorePendingDates(origin) {
  const { page, dialog, button, row } = await openBoard(
    origin,
    false,
    "support",
  );
  const field = dialog.getByLabel("批次起点");
  const select = (id) => row(id).locator(".studioName").click();
  await select("trial");
  await field.fill("");
  await row("ext").locator(".studioRank").press("ArrowDown");
  await select("next");
  await field.fill("2027-02-16");
  // Reload straight after editing, before the keep-and-exit snapshot.
  await page.reload();
  await page.getByRole("button", { name: "沉浸排期", exact: true }).click();
  await select("trial");
  assert.equal(await field.inputValue(), "");
  assert.ok(await button("确认落位").isDisabled());
  await select("next");
  assert.equal(await field.inputValue(), "2027-02-16");
  await button("单项操作").click();
  await button("清除本项日期与人选，保留依赖").click();
  await button("退出沉浸排期").click();
  await button("保留并退出").click();
  await dialog.waitFor({ state: "hidden" });
  await page.reload();
  await page.getByRole("button", { name: "沉浸排期", exact: true }).click();
  await button("撤销").click();
  for (const action of [null, "撤销", "重做"]) {
    if (action) await button(action).click();
    await select("trial");
    assert.equal(await field.inputValue(), "");
    assert.ok(await button("确认落位").isDisabled());
    await select("next");
    assert.equal(await field.inputValue(), "2027-02-16");
  }
  await button("退出沉浸排期").click();
  await button("放弃草稿").click();
  await dialog.waitFor({ state: "hidden" });
  await page.getByRole("button", { name: "沉浸排期", exact: true }).click();
  await select("trial");
  assert.equal(await field.inputValue(), monday);
  await select("next");
  // The discarded reorder puts the Feb 1 support task back before this one.
  assert.equal(await field.inputValue(), "2027-02-02");
  // Opposite edits are still undoable locally. A clean exit must not leave
  // an implicit draft that changes the next session's proposed date.
  for (const direction of ["ArrowDown", "ArrowUp"])
    await row("ext").locator(".studioRank").press(direction);
  await select("next");
  await field.fill("2027-02-16");
  assert.ok(await button("预览更改").isDisabled());
  assert.ok(await button("撤销").isEnabled());
  await button("退出沉浸排期").click();
  await dialog.waitFor({ state: "hidden" });
  await page.reload();
  await page.getByRole("button", { name: "沉浸排期", exact: true }).click();
  await select("next");
  assert.equal(await field.inputValue(), "2027-02-02");
  assert.ok(await button("撤销").isDisabled());
  await button("下月").click();
  await row("trial").locator(".studioOwner").click();
  await button("分给林晓").click();
  await button("上月").click();
  for (const action of ["撤销", "重做", "撤销"]) {
    await button(action).click();
    await select("ext");
    await select("trial");
    assert.equal(
      await field.inputValue(),
      action === "重做" ? "2027-03-01" : monday,
    );
  }
  await page.close();
}

async function firstLayoutMonth(origin, reorder) {
  const { page, dialog, button, row } = await openBoard(origin, false, "fresh");
  const field = dialog.getByLabel("批次起点");
  const select = (id) => row(id).locator(".studioName").click();
  await button("全局").click();
  if (reorder) await row("waiting").locator(".studioRank").press("ArrowDown");
  for (const date of ["2027-02-08", "2027-01-28"]) {
    await select("across");
    await field.fill(date);
    await button("整体平移").click();
  }
  for (const action of [null, "撤销", "重做"]) {
    if (action) await button(action).click();
    await select("waiting");
    assert.equal(
      await button("预览更改").isDisabled(),
      !reorder && action !== "撤销",
    );
    assert.equal(
      await field.inputValue(),
      action === "撤销" ? monday : "2027-01-04",
    );
  }
  await page.close();
}

async function holdAcrossDialogs(origin) {
  const { page, dialog, button, row } = await openBoard(origin);
  await row("a").locator(".studioBar").press("ArrowRight");
  await button("预览更改").click();
  const confirm = button("确认保存");
  const impact = page.getByRole("dialog", { name: "核对依赖影响" });
  for (const back of ["Escape", "返回调整"]) {
    await confirm.focus();
    await page.keyboard.down("Enter");
    await impact.waitFor();
    await page.keyboard.down("Enter");
    await page.keyboard.up("Enter");
    assert.ok(await impact.isVisible(), "同次按键不能关闭刚打开的联动核对");
    if (back === "Escape") await page.keyboard.press(back);
    else await impact.getByRole("button", { name: back }).press("Enter");
    await impact.waitFor({ state: "hidden" });
    await page.waitForFunction(
      () => document.activeElement.innerText === "确认保存",
    );
  }
  await page.keyboard.press("Escape");
  await button("撤销").click();
  await button("退出沉浸排期").focus();
  await page.keyboard.down("Enter");
  await dialog.waitFor({ state: "hidden" });
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  assert.equal(await dialog.count(), 0, "长按退出不应重新打开排期");
  await page.close();
}

async function impactWhileStale(origin, lockSuccessor) {
  const { page, button, row } = await openBoard(origin);
  await row("a").locator(".studioBar").press("ArrowRight");
  await button("预览更改").click();
  await button("确认保存").press("Enter");
  const impact = page.getByRole("dialog", { name: "核对依赖影响" });
  await impact.waitFor();
  await lockSuccessor();
  await page.keyboard.press("Escape");
  await impact.waitFor({ state: "hidden" });
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await button("核对新版本").waitFor();
  await page.waitForFunction(
    () => document.activeElement.innerText === "核对新版本",
  );
  await page.close();
}

async function revealLastDay(origin) {
  const { page, dialog, button, row, axis } = await openBoard(
    origin,
    true,
    "end",
  );
  await dialog.getByLabel("休息日").check();
  for (const task of ["longEnd", "last"]) {
    await button("全局").tap();
    const bar = await row(task).locator(".studioBar").boundingBox();
    await page.touchscreen.tap(bar.x + bar.width - 1, bar.y + bar.height / 2);
    const visible = await axis
      .locator('[data-studio-day="2099-12-31"]')
      .evaluate(async (el) => {
        // Allow the selected row and capacity strip to finish resizing.
        await new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(resolve)),
        );
        const r = el.getBoundingClientRect();
        return el.contains(
          document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2),
        );
      });
    assert.ok(visible, task + " 从全局点入日视图，应能直接看见年末最后一天");
  }
  assert.ok(await button("预览更改").isDisabled());
  await page.close();
}

async function freezeThroughLastDay(origin) {
  const { page, dialog, button, row } = await openBoard(origin, true, "end");
  await button("全局").tap();
  const pending = row("pendingEnd");
  await pending.locator(".studioName").tap();
  await button("单项操作").tap();
  assert.ok(await button("将本项设为固定投入").isDisabled());
  assert.match(
    await dialog.locator(".studioPanelBody").innerText(),
    /冻结至 2099-12-31/,
  );
  await button("关闭操作面板").tap();
  await pending.locator(".studioPick").tap();
  assert.ok(await button("设为固定投入").isDisabled());
  await page.close();
}

try {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const origin = "http://127.0.0.1:" + server.address().port;
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
  const client = await browser.newPage();
  await signIn(client, server);
  const call = async (op, body = {}) => {
    const reply = await client.request.post(origin + "/api/plan", {
      headers: { origin, "x-shixu": "1" },
      data: { op, group: "demo", ...body },
    });
    assert.equal(reply.status(), 200, await reply.text());
    const { data, revision } = await reply.json();
    return { data, revision };
  };
  const save = (data, revision) =>
    call("save", {
      data,
      revision,
      action: "沉浸缩放样例",
      planning: true,
      resources: true,
      featureTree: true,
      dualDelivery: true,
      dependencyTree: true,
      phaseDependencies: true,
      phaseDeadlines: true,
      studio: true,
    });
  await save(example(), (await call("read")).revision);
  const before = await call("read");
  await protectedDates(origin, "readonly");
  await protectedDates(origin, "link");
  await restorePendingDates(origin);
  await firstLayoutMonth(origin, false);
  await firstLayoutMonth(origin, true);
  await keepDailyEditing(origin);
  await desktop(origin);
  await changeColumnsDuringDrag(origin);
  await dragAcrossMonth(origin);
  await dragOutside(origin);
  await phone(origin);
  await phone(origin, true);
  await holdAcrossDialogs(origin);
  await revealLastDay(origin);
  assert.deepEqual(await call("read"), before, "浏览时间轴不得写入计划");
  const changed = example();
  changed.calendar["2027-03-02"] = false;
  const frozen = changed.projects.find((p) => p.id === "end");
  frozen.freezeUntil = "2099-12-31";
  frozen.rootTasks.push({
    id: "pendingEnd",
    name: "年末待排",
    start: "",
    owner: "p2",
    days: 1,
    rate: 1,
  });
  await protectedDates(origin, "stale", () => save(changed, before.revision));
  await freezeThroughLastDay(origin);
  assert.equal((await call("read")).revision, before.revision + 1);
  await impactWhileStale(origin, () => {
    changed.projects[0].rootTasks[1].locked = true;
    return save(changed, before.revision + 1);
  });
  const after = await call("read");
  assert.equal(after.revision, before.revision + 2);
  assert.equal(after.data.projects[0].rootTasks[1].locked, true);
  assert.deepEqual(errors, []);
  console.log(
    "沉浸排期跨月对齐、全局试排拖动、快捷键、滚轮与双指缩放还原、草稿保护通过",
  );
} finally {
  Date.now = realNow;
  await browser?.close();
  server.closeAllConnections();
  server.close();
  db.close();
}
