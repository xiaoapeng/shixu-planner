import assert from "node:assert/strict";
import { once } from "node:events";
import { makeServer } from "../../portable/server.mjs";
import { connect } from "../../portable/sqlite.mjs";
import { sample } from "../../src/domain/sample.ts";
import { signIn } from "../session-client.mjs";

const { chromium } = await import(
  process.env.PLAYWRIGHT_MODULE || "playwright"
);
const db = connect(":memory:");
const server = makeServer(db);
const wide = { width: 932, height: 430 };
const narrow = { width: 390, height: 844 };
const landscape = { width: 844, height: 390 };
const now = new Date("2027-01-04T12:00:00+08:00");
const realNow = Date.now;

async function scrollableLabels(page, dialog) {
  const view = dialog.locator(".studioView");
  const detail = dialog.locator(".studioScaleDetail");
  for (const row of [".studioMarks", ".studioPhases"]) {
    await page.setViewportSize(wide);
    await view.evaluate((el) => (el.scrollLeft = 0));
    const label = dialog
      .locator(row)
      .getByRole("button", { name: /交接节点1/ });
    await label.tap();
    await detail.waitFor();
    await page.setViewportSize(narrow);
    await page.waitForFunction(() => {
      const view = document.querySelector(".studioView");
      const button = document.activeElement;
      if (!button.matches('.studioScaleLabel[aria-expanded="true"]'))
        return false;
      const left = view
        .querySelector(".studioHead .studioLabelHead")
        .getBoundingClientRect().right;
      const right = view.getBoundingClientRect().right;
      const rect = button.getBoundingClientRect();
      return (
        rect.left >= left - 1 &&
        Math.min(rect.right, rect.left + 30) <= right + 1
      );
    });
    assert.match(await detail.innerText(), /交接节点1/);
    assert.ok(await label.evaluate((el) => el === document.activeElement));
    // Scrolling away deliberately must not snap back to the open detail.
    await view.evaluate((el) => (el.scrollLeft = 0));
    await detail.waitFor({ state: "hidden" });
    assert.equal(await view.evaluate((el) => el.scrollLeft), 0);
    assert.equal(await dialog.locator(".studioCalendar:focus").count(), 1);

    await page.setViewportSize(wide);
    await label.tap();
    await detail.waitFor();
    await page.keyboard.press("Escape");
    await detail.waitFor({ state: "hidden" });
    await page.setViewportSize(narrow);
    await page.waitForFunction(
      () => document.querySelector(".studioView").scrollLeft > 0,
    );
    assert.ok(await label.evaluate((el) => el === document.activeElement));
    await view.evaluate((el) => (el.scrollLeft = 0));
    await page.keyboard.press("Enter");
    await detail.waitFor();
    assert.ok(await view.evaluate((el) => el.scrollLeft > 0));
    assert.match(await detail.innerText(), /交接节点1/);
    await page.keyboard.press("Escape");
    await detail.waitFor({ state: "hidden" });
  }
}

async function foldedDeadlines(page, dialog) {
  const dates = ["10", "17", "24", "31"].map((day) => "2027-01-" + day);
  await dialog.getByRole("button", { name: "折叠A批" }).tap();
  await dialog.getByRole("button", { name: "全局", exact: true }).tap();
  const lines = dialog.locator(".studioDeadline");
  const labels = lines.locator(".studioScaleLabel");
  const checkLines = async () =>
    assert.deepEqual(
      await lines.evaluateAll((nodes) => nodes.map((n) => n.title).sort()),
      dates.map((d) => "阶段截止 " + d),
    );
  await labels.first().waitFor();
  await checkLines();
  const track = await dialog
    .locator(".studioTimeline:has(.studioDeadline)")
    .boundingBox();
  const boxes = [];
  const detail = dialog.locator(".studioScaleDetail");
  const listed = [];
  for (const label of await labels.all()) {
    const r = await label.boundingBox();
    assert.ok(r.x >= track.x - 1 && r.x + r.width <= track.x + track.width + 1);
    for (const other of boxes)
      assert.ok(
        r.x + r.width <= other.x + 1 ||
          other.x + other.width <= r.x + 1 ||
          r.y + r.height <= other.y + 1 ||
          other.y + other.height <= r.y + 1,
        "折叠批次的阶段截止标签不能互相遮挡",
      );
    boxes.push(r);
    await label.tap();
    listed.push(...((await detail.innerText()).match(/2027-01-\d{2}/g) ?? []));
    await page.keyboard.press("Escape");
    await detail.waitFor({ state: "hidden" });
    assert.ok(await dialog.isVisible());
  }
  assert.ok(boxes.length < dates.length, "密集的周日截止应合并显示");
  assert.deepEqual(listed.sort(), dates);
  // Tap the arrow centre where it can overlap the deadline label.
  const [x, y] = await dialog
    .locator("[data-studio-edge] path[transform]")
    .evaluate((el) => {
      const p = new DOMPoint(0, -4).matrixTransform(el.getScreenCTM());
      return [p.x, p.y];
    });
  await page.touchscreen.tap(x, y);
  const pair = dialog.locator(".studioPair");
  assert.match(await pair.innerText(), /准备.*→.*验收0/s);
  assert.equal(await detail.count(), 0);
  await page.keyboard.press("Escape");
  await pair.waitFor({ state: "hidden" });
  // The focused last group joins the first in portrait, then splits off again.
  const last = lines.getByRole("button", { name: /2027-01-31/ });
  const merged = lines.getByRole("button", { name: /2027-01-10.*2027-01-31/s });
  const viewport = dialog.locator(".studioView");
  // Keep the fifth row in sight even when only the height changes.
  await page.setViewportSize({ width: landscape.width, height: narrow.height });
  await merged.waitFor({ state: "hidden" });
  await viewport.evaluate((el) => (el.scrollTop = 0));
  await last.tap();
  await detail.waitFor();
  await page.setViewportSize(landscape);
  await page.waitForFunction(() => {
    const view = document.querySelector(".studioView");
    const active = document.activeElement;
    const area = active.getBoundingClientRect();
    return (
      active.closest(".studioDeadline") &&
      view.scrollTop > 0 &&
      area.top >=
        view.querySelector(".studioHead").getBoundingClientRect().bottom &&
      area.bottom <=
        view.querySelector(".studioBalance").getBoundingClientRect().top
    );
  });
  const initial = await detail.innerText();
  assert.match(initial, /2027-01-31/);
  for (const size of [narrow, landscape]) {
    await page.setViewportSize(size);
    await merged.waitFor({ state: size === narrow ? "visible" : "hidden" });
    assert.ok(await last.evaluate((el) => el === document.activeElement));
    assert.ok((await detail.innerText()).includes(initial));
  }
  assert.equal(await detail.innerText(), initial);
  await page.keyboard.press("Escape");
  await detail.waitFor({ state: "hidden" });
  assert.ok(await dialog.isVisible());
  assert.ok(await last.evaluate((el) => el === document.activeElement));
  await page.setViewportSize(narrow);
  await merged.waitFor();
  await merged.tap();
  await detail.waitFor();
  await viewport.evaluate((el) => (el.scrollTop = 420));
  await detail.waitFor({ state: "hidden" });
  assert.ok(await dialog.isVisible());
  assert.ok(await viewport.evaluate((el) => el.scrollTop > 150));
  assert.ok(await dialog.locator(".studioCalendar:focus").count());
  await viewport.evaluate((el) => (el.scrollTop = 0));
  await dialog.getByLabel("休息日", { exact: true }).check();
  await checkLines();
  assert.equal(await labels.count(), 0);
  await dialog.locator('[data-studio-task="tail0"] .studioName').tap();
  await viewport.evaluate((el) => (el.scrollTop = 300));
  await page.waitForFunction(
    () => document.querySelector(".studioView").scrollTop === 300,
  );
  const settle = () =>
    page.evaluate(
      () =>
        new Promise((done) =>
          requestAnimationFrame(() => requestAnimationFrame(done)),
        ),
    );
  await page.setViewportSize({ ...narrow, height: narrow.height + 2 });
  await settle();
  assert.equal(
    await viewport.evaluate((el) => el.scrollTop),
    300,
    "不应跳回已滚出屏幕的旧焦点",
  );

  // The offscreen task keeps keyboard focus as its bar turns into a date
  // link. This replacement must not undo a deliberate vertical scroll.
  const desktop = { width: 1440, height: 760 };
  await page.setViewportSize(desktop);
  const end = dialog.locator('[data-studio-day="2027-01-31"]');
  await end.waitFor();
  const prep = dialog.locator('[data-studio-task="prep"]');
  await prep.locator(".studioBar").focus();
  await viewport.evaluate((el) => (el.scrollTop = 360));
  await settle();
  const top = () => viewport.evaluate((el) => el.scrollTop);
  assert.equal(await top(), 360);
  const r = await end.boundingBox();
  await page.mouse.move(r.x + r.width / 2, r.y + r.height / 2);
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, -100);
  await page.keyboard.up("Control");
  const arrow = prep.locator(".studioOutside:focus");
  await arrow.waitFor();
  assert.equal(await top(), 360);
  await page.setViewportSize({ ...desktop, height: desktop.height - 2 });
  await settle();
  assert.equal(await arrow.count(), 1);
  assert.equal(await top(), 360, "缩短窗口时不应跳回屏外任务的日期箭头");
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, 110);
  await page.keyboard.up("Control");
  const bar = prep.locator(".studioBar:focus");
  await bar.waitFor();
  assert.equal(await top(), 360);
  await page.setViewportSize({ ...desktop, height: desktop.height - 4 });
  await settle();
  assert.equal(await bar.count(), 1);
  assert.equal(await top(), 360, "日期箭头变回任务条后仍应保留浏览位置");
  await page.keyboard.press("Enter");
  await settle();
  const shown = await prep.evaluate((row) => {
    const view = row.closest(".studioView");
    return {
      scroll: view.scrollTop,
      header: view.querySelector(".studioHead").getBoundingClientRect().bottom,
      bar: row.querySelector(".studioBar")?.getBoundingClientRect().top,
      focus: document.activeElement.className,
    };
  });
  assert.ok(
    shown.scroll < 360 && shown.bar >= shown.header,
    "回车操作后才返回原任务 " + JSON.stringify(shown),
  );
}

async function balanceSplit(page, dialog) {
  // The preceding project ended on a temporary drill-down from global.
  // The account keeps global across projects. Open a scrollable month
  // explicitly for the January keyboard and rotation checks below.
  await dialog.locator('.studioZoom button.on').waitFor();
  assert.equal(await dialog.locator(".studioZoom button.on").innerText(), "全局");
  const month = dialog.getByLabel("排期月份");
  await month.fill("2027-02");
  await month.fill("2027-01");
  await dialog.locator('[data-studio-day="2027-01-05"]').waitFor();
  await dialog.locator('[data-studio-task="pending"] .studioName').tap();
  const start = dialog.getByLabel("批次起点");
  await page.setViewportSize(landscape);
  await start.fill("2027-01-18");
  const view = dialog.locator(".studioView");
  await dialog.locator('[data-studio-day="2027-01-05"]').focus();
  await view.evaluate((el) => (el.scrollLeft = 180));
  await page.waitForFunction(
    () => document.querySelector(".studioView").scrollLeft === 180,
  );
  await page.setViewportSize({ ...landscape, height: landscape.height + 2 });
  await page.evaluate(
    () =>
      new Promise((done) =>
        requestAnimationFrame(() => requestAnimationFrame(done)),
      ),
  );
  assert.equal(await view.evaluate((el) => el.scrollLeft), 180);
  await dialog.locator('[data-studio-day="2027-01-13"]').focus();
  await page.keyboard.press("Tab");
  const day = dialog.locator('[data-studio-day="2027-01-14"]:focus');
  await day.waitFor();
  await page.setViewportSize(narrow);
  await page.waitForFunction(() => {
    const button = document.activeElement;
    const r = button.getBoundingClientRect();
    return button.contains(
      document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2),
    );
  });
  assert.equal(await day.count(), 1);
  assert.equal(await start.inputValue(), "2027-01-18");
  await page.keyboard.press("Enter");
  assert.equal(await start.inputValue(), "2027-01-14");
  await start.fill("");
  await dialog.getByRole("button", { name: "全局", exact: true }).tap();
  const low = dialog.locator('[data-studio-balance="2027-01-29"]');
  await low.focus();
  assert.match(
    await low.getAttribute("aria-label"),
    /2027-01-04 至 2027-01-29 .*最低余量 0\.27/,
  );
  await page.setViewportSize(landscape);
  // Wait for the monthly interval to split into weeks without refocusing it.
  await dialog
    .getByRole("button", { name: /2027-01-25 至 2027-01-29 .*最低余量 0\.27/ })
    .waitFor();
  assert.ok(await low.evaluate((el) => el === document.activeElement));
  // The first week's low disappears when the month is merged. Focus
  // follows the containing interval and announces its actual minimum.
  await dialog.locator('[data-studio-balance="2027-01-04"]').focus();
  await page.setViewportSize(narrow);
  await dialog
    .getByRole("button", { name: /2027-01-04 至 2027-01-29 .*最低余量 0\.27/ })
    .waitFor();
  assert.ok(await low.evaluate((el) => el === document.activeElement));
  await page.keyboard.press("Enter");
  await dialog.locator('[data-studio-day="2027-01-29"]:focus').waitFor();
  assert.equal(await start.inputValue(), "");
}

async function heldOverviewKeys(page, dialog) {
  const start = dialog.getByLabel("批次起点");
  const requested = "2027-01-18";
  await dialog.locator('[data-studio-task="a"] .studioName').tap();
  for (const attr of ["data-studio-zoom", "data-studio-balance"]) {
    for (const key of ["Enter", "Space"]) {
      await page.setViewportSize(narrow);
      // The preview extends the global window enough to group the days.
      await start.fill(requested);
      await dialog.getByRole("button", { name: "全局", exact: true }).tap();
      const zoom = dialog.locator(`[${attr}]`).first();
      await zoom.focus();
      const date = await zoom.getAttribute(attr);
      assert.notEqual(date, requested);
      const day = dialog.locator(`[data-studio-day="${date}"]`);
      await page.keyboard.down(key);
      if (key === "Space") await page.setViewportSize(landscape);
      await day.waitFor();
      await dialog.locator(`[data-studio-day="${date}"]:focus`).waitFor();
      if (key === "Enter") await page.keyboard.down(key);
      await page.keyboard.up(key);
      assert.equal(await start.inputValue(), requested, attr + " " + key);
      if (key === "Enter") {
        await page.keyboard.press("Enter");
        assert.equal(await start.inputValue(), date);
      }
    }
  }
}

async function pinchOverPreview(page, dialog) {
  const cdp = await page.context().newCDPSession(page);
  const send = async (phase, ...touchPoints) => {
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touch" + phase,
      touchPoints,
    });
    await page.evaluate(
      () =>
        new Promise((done) =>
          requestAnimationFrame(() => requestAnimationFrame(done)),
        ),
    );
  };
  const button = (name) => dialog.getByRole("button", { name, exact: true });
  const row = (id) => dialog.locator(`[data-studio-task="${id}"]`);
  const axis = dialog.locator("[data-axis-ruler]");
  const start = dialog.getByLabel("批次起点");
  await page.setViewportSize({ width: 1024, height: 768 });
  // The later request extends the full view beyond the scheduled project.
  for (const [request, right, left, selector] of [
    ["22", "14", "12", ".studioBar"],
    ["22", "14", "12", ".studioHandle"],
    ["08", "08", "06", ".studioBar"],
  ]) {
    await row("c").locator(".studioRank").press("ArrowDown");
    await row("a").locator(".studioName").tap();
    await start.fill("2027-01-" + request);
    await button("全局").tap();
    const bar = await row("b").locator(selector).boundingBox();
    const y = bar.y + bar.height / 2;
    const contact = async (day, id) => {
      const rect = await axis
        .locator(`[data-studio-day="2027-01-${day}"]`)
        .boundingBox();
      return { id, x: rect.x + rect.width / 2, y };
    };
    const first = await contact(right, 1);
    const second = await contact(left, 2);
    const frame = () =>
      axis.evaluate(
        (axis, x) => ({
          first: axis.dataset.first,
          last: axis.dataset.last,
          cell: Number(axis.dataset.cell),
          day: document
            .elementFromPoint(x, axis.getBoundingClientRect().bottom - 10)
            ?.closest("[data-studio-day]")?.dataset.studioDay,
        }),
        (first.x + second.x) / 2,
      );
    const before = await frame();
    assert.equal(before.last, "2027-01-" + request);
    assert.ok(before.day);
    await send("Start", { id: 1, x: bar.x + bar.width / 2, y });
    await send("Move", first);
    assert.equal(await dialog.locator("[data-gesture-active]").count(), 1);
    assert.deepEqual(await frame(), before);
    await send("Start", first, second);
    assert.equal(await dialog.locator("[data-gesture-active]").count(), 0);
    assert.deepEqual(await frame(), before, "双指接管时保留原试排范围");
    // A touch move can reach the page after the first animation frame.
    // Wait for a new scale, then independently check its range and pivot.
    const pinchTo = async (point, previous) => {
      await send("Move", first, point);
      await dialog
        .locator(`[data-axis-ruler][data-cell]:not([data-cell="${previous.cell}"])`)
        .waitFor({ timeout: 1500 });
      return frame();
    };
    const zoomed = await pinchTo(
      { ...second, x: 2 * second.x - first.x },
      before,
    );
    assert.ok(zoomed.cell > before.cell);
    assert.equal(zoomed.day, before.day);
    assert.deepEqual(await pinchTo(second, zoomed), before);
    await send("End");
    assert.deepEqual(await frame(), before);
    assert.equal(await start.inputValue(), "2027-01-" + request);
    assert.ok(await row("a").locator(".studioBar.ghost").isVisible());
    // Changing selection keeps the zoom pinned. Explicitly fitting again
    // recomputes the bounds without the previous ghost.
    await row("b").locator(".studioName").tap();
    assert.deepEqual(await frame(),before);
    await button("全局").tap();
    assert.equal((await frame()).last, "2027-01-08");
    await button("撤销").tap();
    assert.ok(await button("预览更改").isDisabled());
  }
  await cdp.detach();
}

let browser;
try {
  Date.now = () => now.getTime();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const origin = "http://127.0.0.1:" + server.address().port;
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
  const page = await browser.newPage({
    viewport: narrow,
    hasTouch: true,
    isMobile: true,
  });
  page.setDefaultTimeout(5000);
  await page.clock.setFixedTime(now);
  await signIn(page, server);
  const api = async (op, body = {}) => {
    const response = await page.request.post(origin + "/api/plan", {
      headers: { origin, "x-shixu": "1" },
      data: { op, group: "demo", ...body },
    });
    assert.equal(response.status(), 200, await response.text());
    return response.json();
  };
  const data = sample();
  const project = data.projects[0];
  data.projects = [project];
  data.calendar = {};
  project.from = "2027-01-01";
  project.to = "2027-03-31";
  project.features = [];
  project.rootTasks = [
    { id: "plan", name: "交接", owner: "", start: "", days: 1, rate: 1 },
  ];
  for (const key of ["phases", "marks"]) {
    project[key] = [project.from, "2027-01-19", "2027-02-09", "2027-03-02"].map(
      (date, i) => ({ id: key + i, name: "交接节点" + i, date, color: i % 3 }),
    );
  }
  data.projects.push({
    id: "pinch",
    name: "临时试排",
    from: "2027-01-04",
    to: "2027-01-08",
    features: [],
    phases: [],
    marks: [],
    rootTasks: [..."abcdefgh"].map((id) => ({
      id,
      name: "任务" + id,
      start: id === "b" ? "2027-01-05" : "",
      owner: id === "a" ? "p2" : id === "b" ? "p0" : "",
      days: 1,
      rate: 1,
    })),
    studio: { order: [..."abcdefgh"], batches: [["a"], ["b"]], fixed: [] },
  });
  const ids = ["sun1", "sun2", "sun3", "sun4"];
  const tail = Array.from({ length: 15 }, (_, i) => ({
    id: "tail" + i,
    name: "待分工" + i,
    start: "",
    owner: "",
    days: 1,
    rate: 1,
  }));
  data.projects.push({
    id: "deadlines",
    name: "周日截止",
    from: "2027-01-01",
    to: "2027-01-31",
    features: [],
    marks: [],
    phases: ["01", "11", "18", "25"].map((day, i) => ({
      id: "phase" + i,
      name: "阶段" + i,
      date: "2027-01-" + day,
      color: i,
    })),
    rootTasks: [
      {
        id: "prep",
        name: "准备",
        owner: "p4",
        start: "2027-01-07",
        rate: 1,
        days: 1,
      },
      ...ids.map((id, i) => ({
        id,
        name: "验收" + i,
        owner: "p1",
        start: "2027-01-" + ["08", "11", "12", "13"][i],
        rate: 1,
        days: 1,
        phaseDeadline: { id: "phase" + i, advance: 0 },
        ...(i === 0 ? { predecessors: [{ id: "prep", lag: 0 }] } : {}),
      })),
      ...tail,
    ],
    studio: {
      order: [
        ...tail.slice(0, 3).map((t) => t.id),
        "prep",
        ...ids,
        ...tail.slice(3).map((t) => t.id),
      ],
      batches: [ids],
      fixed: [],
    },
  });
  const interval = {
    from: "2027-01-04",
    to: "2027-02-26",
    features: [],
    phases: [],
    marks: [],
  };
  data.projects.push(
    {
      ...interval,
      id: "balance",
      name: "最低余量",
      rootTasks: [
        {
          id: "pending",
          name: "待排",
          owner: "p3",
          start: "",
          days: 1,
          rate: 1,
        },
      ],
      studio: { order: ["pending"], batches: [["pending"]], fixed: [] },
    },
    {
      ...interval,
      id: "external",
      name: "外部占用",
      rootTasks: [
        {
          id: "load",
          name: "值守",
          owner: "p3",
          start: "2027-01-29",
          days: 0.73,
          rate: 0.73,
        },
      ],
    },
  );
  const { revision } = await api("save", {
    revision: (await api("read")).revision,
    data,
    action: "表头与触摸缩放样例",
    planning: true,
    dependencyTree: true,
    phaseDependencies: true,
    phaseDeadlines: true,
    studio: true,
  });
  const entry = { name: "沉浸排期", exact: true };
  const openStudio = async (id) => {
    await page.goto(origin + "/?group=demo&project=" + id);
    await page.getByRole("button", { name: "排期工具", exact: true }).tap();
    await page.getByRole("button", entry).tap();
  };
  await openStudio(project.id);
  const dialog = page.getByRole("dialog", entry);
  await scrollableLabels(page, dialog);
  await dialog.getByRole("button", { name: "全局", exact: true }).tap();
  const detail = dialog.locator(".studioScaleDetail");
  for (const row of [".studioMarks", ".studioPhases"]) {
    await page.setViewportSize(wide);
    const chosen = dialog
      .locator(row)
      .getByRole("button", { name: /交接节点1/ });
    const merged = dialog
      .locator(row)
      .getByRole("button", { name: /交接节点0.*交接节点1/s });
    await merged.waitFor({ state: "hidden" });
    await chosen.tap();
    await detail.waitFor();
    for (const size of [narrow, wide, narrow]) {
      await page.setViewportSize(size);
      await merged.waitFor({ state: size === narrow ? "visible" : "hidden" });
      assert.ok(
        await chosen.evaluate((el) => el === document.activeElement),
        row,
      );
      assert.match(await detail.innerText(), /交接节点1/);
    }
    await page.keyboard.press("Escape");
    await detail.waitFor({ state: "hidden" });
    assert.ok(await dialog.isVisible());
    assert.ok(await chosen.evaluate((el) => el === document.activeElement));
  }
  await openStudio("pinch");
  await pinchOverPreview(page, dialog);
  // Switching to an assigned task while dragging reveals the capacity row.
  // The resulting scrollbar must not move the date under the pointer.
  await page.setViewportSize({ width: 1280, height: 800 });
  await dialog.locator('[data-studio-task="c"] .studioName').click();
  await dialog.getByRole("button", { name: "全局", exact: true }).click();
  const view = dialog.locator(".studioView");
  const overflowing = () =>
    view.evaluate((v) => v.scrollHeight > v.clientHeight);
  const bar = dialog.locator('[data-studio-task="b"] .studioBar');
  const target = dialog.locator('[data-studio-day="2027-01-07"]');
  const before = await target.boundingBox();
  assert.equal(await overflowing(), false);
  const source = await bar.boundingBox();
  const y = source.y + source.height / 2;
  await page.mouse.move(source.x + source.width / 2, y);
  await page.mouse.down();
  await page.mouse.move(before.x + before.width / 2, y, { steps: 5 });
  await dialog.locator(".studioBalance").waitFor();
  await page.evaluate(
    () =>
      new Promise((r) =>
        requestAnimationFrame(() =>
          requestAnimationFrame(() => requestAnimationFrame(r)),
        ),
      ),
  );
  assert.equal(await overflowing(), true);
  assert.deepEqual(await target.boundingBox(), before);
  await page.mouse.up();
  assert.equal(await dialog.getByLabel("批次起点").inputValue(), "2027-01-07");
  await dialog.getByRole("button", { name: "撤销", exact: true }).click();
  assert.ok(
    await dialog
      .getByRole("button", { name: "预览更改", exact: true })
      .isDisabled(),
  );
  await heldOverviewKeys(page, dialog);
  await page.setViewportSize(narrow);
  await openStudio("balance");
  await balanceSplit(page, dialog);
  await page.setViewportSize(narrow);
  await openStudio("deadlines");
  await foldedDeadlines(page, dialog);
  assert.equal((await api("read")).revision, revision);
  console.log(
    "横竖屏保留阶段、里程碑详情与最低余量焦点，双指接管保留试排范围及起点，折叠批次可查看截止日期及依赖",
  );
} finally {
  Date.now = realNow;
  await browser?.close();
  server.closeAllConnections();
  server.close();
  db.close();
}
