import assert from "node:assert/strict";
import { once } from "node:events";
import { makeServer } from "../../portable/server.mjs";
import { connect } from "../../portable/sqlite.mjs";
import { sample } from "../../src/domain/sample.ts";
import { signIn } from "../session-client.mjs";

const engine = process.env.WB_ENGINE || "chromium";
const { [engine]: browserType } = await import(
  process.env.PLAYWRIGHT_MODULE || "playwright"
);
const db = connect(":memory:");
const server = makeServer(db);
const now = new Date("2027-02-03T12:00:00+08:00");
const realNow = Date.now;

function boundaryProject(leading) {
  const id = leading ? "left" : "right";
  const start = leading ? "2027-01-02" : "2027-01-29";
  const actual = leading ? "2027-01-03" : "2027-01-31";
  const task = { start, actual, days: 1, rate: 1 };
  return {
    id,
    name: leading ? "月初交接" : "月末交接",
    from: leading ? start : "2027-01-01",
    to: "2027-01-31",
    marks: [{ id: id + "mark", name: "交接", date: actual, color: 1 }],
    features: [],
    phases: [],
    rootTasks: [
      { ...task, id: id + "a", name: "接口交付", owner: "p2" },
      {
        ...task,
        id: id + "b",
        name: "联调签收",
        owner: "p0",
        predecessors: [{ id: id + "a", type: "FF", lag: 0 }],
      },
    ],
  };
}

const chain = {
  ...boundaryProject(false),
  id: "scroll",
  name: "月末连续交接",
  marks: [],
  phases: [{ id: "scrollStage", name: "交接", date: "2027-01-01", color: 0 }],
  rootTasks: Array.from({ length: 260 }, (_, i) => ({
    id: "row" + i,
    name: "工序" + String(i).padStart(3, "0"),
    owner: "p" + (i % 3),
    days: 0.01,
    rate: 0.01,
    start: "2027-01-29",
    actual: "2027-01-31",
    phaseDeadline: { id: "scrollStage", advance: 0 },
    predecessors: i ? [{ id: "row" + (i - 1), type: "FF", lag: 0 }] : [],
  })),
};

// Measure the rendered markers and the contiguous hit area of the stroke.
// A successful click alone does not detect a half-clipped wire.
function boundaryHit(path) {
  const svg = path.ownerSVGElement.getBoundingClientRect();
  const midpoint = path
    .getPointAtLength(path.getTotalLength() / 2)
    .matrixTransform(path.getScreenCTM());
  const tip = path.parentNode.querySelector("path[transform]");
  const nearTip = new DOMPoint(0, -1).matrixTransform(tip.getScreenCTM());
  const arrow = new DOMPoint(0, -4).matrixTransform(tip.getScreenCTM());
  const tipActive =
    document
      .elementFromPoint(nearTip.x, nearTip.y)
      ?.closest("[data-studio-edge]") === path.parentNode;
  const clipped = [];
  for (const selector of ["circle", "path[transform]"]) {
    const marker = path.parentNode
      .querySelector(selector)
      .getBoundingClientRect();
    if (
      !marker.width ||
      marker.left < svg.left - 0.05 ||
      marker.right > svg.right + 0.05
    )
      clipped.push(selector);
  }
  const y = Math.round(midpoint.y);
  let run = 0,
    width = 0,
    centre;
  // At the board edge a hit area may extend mostly to one side.
  for (
    let x = Math.floor(midpoint.x) - 14;
    x <= Math.ceil(midpoint.x) + 14;
    x++
  ) {
    run = document.elementFromPoint(x, y) === path ? run + 1 : 0;
    if (run > width) {
      width = run;
      centre = x - Math.floor(run / 2);
    }
  }
  return {
    x: centre,
    y,
    width,
    clipped,
    tipActive,
    arrow: { x: arrow.x, y: arrow.y },
  };
}
let browser;
try {
  Date.now = () => now.getTime();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const origin = "http://127.0.0.1:" + server.address().port;
  browser = await browserType.launch({
    executablePath: engine === "chromium" ? process.env.CHROME_PATH : undefined,
  });
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: engine !== "firefox",
    deviceScaleFactor: 2,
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
  const boundaries = [boundaryProject(false), boundaryProject(true)];
  data.projects = [project, ...boundaries, chain];
  data.calendar = {};
  const work = (id, name, owner, start, days) => ({
    id,
    name,
    owner,
    start,
    days,
    rate: 1,
  });
  Object.assign(project, {
    from: "2027-01-01",
    to: "2027-03-31",
    features: [],
    phases: [],
    marks: [],
    rootTasks: [
      work("wa", "接口开发", "p2", "2027-01-29", 0.5),
      work("wb", "页面开发", "p2", "2027-01-29", 0.5),
      {
        ...work("wc", "联调验收", "p0", "2027-02-01", 1),
        predecessors: [
          { id: "wa", lag: 0 },
          { id: "wb", lag: 0 },
        ],
      },
    ],
    studio: {
      order: ["wa", "wb", "wc"],
      fixed: [],
      batches: [["wa", "wb"], ["wc"]],
    },
  });
  const { revision } = await api("save", {
    revision: (await api("read")).revision,
    data,
    action: "折叠批次跨月依赖",
    planning: true,
    featureTree: true,
    dependencyTree: true,
    resources: true,
    dualDelivery: true,
    phaseDependencies: true,
    phaseDeadlines: true,
    studio: true,
  });
  await page.goto(origin + "/?group=demo&project=" + project.id);
  const button = (name, scope = page) =>
    scope.getByRole("button", { name, exact: true });
  await button("排期工具").tap();
  await button("沉浸排期").tap();
  const dialog = page.getByRole("dialog", { name: "沉浸排期", exact: true });
  await button("全局", dialog).tap();
  const paths = dialog.locator("[data-studio-edge] .hit");
  const panel = dialog.locator(".studioPanel.edges");
  for (const folded of [false, true]) {
    if (folded) await button("折叠A批", dialog).tap();
    await paths.nth(1).waitFor({ state: "attached" });
    // Find an actual touch point on the SVG, including both hit areas
    // after folding. A path's bounding-box centre can miss its curve.
    const point = await paths.evaluateAll((all, folded) => {
      const path = all.find((p) =>
        p.querySelector("title").textContent.includes("接口开发"),
      );
      const matrix = path.getScreenCTM();
      const length = path.getTotalLength();
      for (let n = 1; n < 10; n++) {
        const q = path
          .getPointAtLength((length * n) / 10)
          .matrixTransform(matrix);
        const x = Math.round(q.x),
          y = Math.round(q.y);
        const hits = document
          .elementsFromPoint(x, y)
          .filter((el) => all.includes(el));
        if (hits.includes(path) && hits.length === (folded ? 2 : 1))
          return { x, y };
      }
    }, folded);
    assert.ok(
      point,
      folded ? "折叠后应有两条重叠连线" : "展开时应能单独点选接口开发",
    );
    await page.touchscreen.tap(point.x, point.y);
    await panel.waitFor();
    const pairs = await panel.locator(".studioPair b").allInnerTexts();
    assert.equal(pairs.length, folded ? 2 : 1);
    assert.ok(pairs.some((s) => /接口开发.*→.*联调验收/.test(s)));
    if (folded) {
      assert.ok(pairs.some((s) => /页面开发.*→.*联调验收/.test(s)));
      assert.match(await panel.innerText(), /2 条依赖线重叠/);
    }
    await page.keyboard.press("Escape");
    await panel.waitFor({ state: "hidden" });
    assert.ok(await dialog.isVisible());
  }
  assert.equal((await api("read")).revision, revision);
  console.log("全局视图可点选单条依赖，折叠批次后点按重叠处可核对两条依赖");
  const desktop = await browser.newPage({
    viewport: { width: 1280, height: 800 },
  });
  desktop.setDefaultTimeout(5000);
  await desktop.clock.setFixedTime(now);
  await signIn(desktop, server);
  const failures = [];
  for (const screen of [page, desktop]) {
    const mobile = screen === page;
    const studio = screen.getByRole("dialog", {
      name: "沉浸排期",
      exact: true,
    });
    const rest = studio.getByLabel("休息日");
    const wire = studio.locator("[data-studio-edge] .hit");
    const overview = button("全局", studio);
    const press = (x, y) =>
      mobile ? screen.touchscreen.tap(x, y) : screen.mouse.click(x, y);
    async function inspect({ x, y }, from, to) {
      await press(x, y);
      const details = studio.locator(".studioPair");
      await details.filter({ hasText: from }).waitFor();
      const label = await details.locator("b").innerText();
      assert.deepEqual(
        label.split(" → ").map((s) => s.split(" / ").at(-1)),
        [from, to],
      );
      assert.match(await details.locator("small").innerText(), /完成后完成/);
      await screen.keyboard.press("Escape");
      await details.waitFor({ state: "hidden" });
      assert.ok(await studio.isVisible());
    }
    for (const p of [...boundaries, chain]) {
      // Keep the long desktop case at overview scale with clickable intervals.
      if (!mobile && p === chain)
        await screen.setViewportSize({ width: 900, height: 800 });
      await screen.goto(origin + "/?group=demo&project=" + p.id);
      if (mobile) await button("排期工具", screen).tap();
      await button("沉浸排期", screen).click();
      if (p === chain) {
        await rest.uncheck();
        await overview.click();
        const view = studio.locator(".studioView");
        for (const i of [257, 130]) {
          const row = studio.locator('[data-studio-task="row' + i + '"]');
          await row.scrollIntoViewIfNeeded();
          await row.locator(".studioName").click();
          await studio.getByLabel("只看相关连线").setChecked(i === 257);
          await row.evaluate((el) => el.scrollIntoView({ block: "center" }));
          assert.ok(await view.evaluate((el) => el.scrollTop > 0));
          const from = p.rootTasks[i].name,
            to = p.rootTasks[i + 1].name;
          const line = wire.filter({ hasText: from }).filter({ hasText: to });
          const { arrow } = await line.evaluate(boundaryHit);
          const end = studio.locator(
            '[data-studio-task="row' + (i + 1) + '"] .studioDeadline > span',
          );
          assert.match(await end.innerText(), /1\/31 截止/);
          const box = await end.boundingBox();
          assert.ok(
            arrow.x < box.x ||
              arrow.x > box.x + box.width ||
              arrow.y < box.y ||
              arrow.y > box.y + box.height,
            "月末的依赖箭头不能遮住休息日截止标签",
          );
          await inspect(arrow, from, to);
        }
        // Exercise the same strip while the overlay scrollbar is visible.
        for (const key of ["data-studio-zoom", "data-studio-balance"]) {
          const last = studio.locator("[" + key + "]").last();
          assert.match(await last.getAttribute("title"), /至 2027-01-29/);
          const day = await last.getAttribute(key);
          await view.evaluate((el) => (el.scrollTop += 58));
          const box = await last.boundingBox();
          await press(box.x + box.width - 4, box.y + box.height / 2);
          await studio.locator('[data-studio-day="' + day + '"]').waitFor();
          await overview.click();
        }
        continue;
      }
      for (const shown of [true, false]) {
        await rest.setChecked(shown);
        await overview.click();
        assert.equal(await rest.isChecked(), shown);
        const hit = await wire.evaluate(boundaryHit);
        const context = {
          viewport: screen.viewportSize().width,
          project: p.name,
          shown,
          ...hit,
        };
        if (hit.clipped.length || hit.width < 11 || !hit.tipActive)
          failures.push(context);
        assert.ok(hit.width, JSON.stringify(context));
        for (const point of [hit, hit.arrow])
          await inspect(point, "接口交付", "联调签收");
      }
    }
  }
  assert.equal((await api("read")).revision, revision);
  assert.deepEqual(
    failures,
    [],
    "首尾依赖端点均应可见，箭头尖端可点，线中点可点击宽度至少 11 像素",
  );
  console.log("桌面和手机在显示、隐藏休息日时均可核对月初与月末的同日完成依赖");
  console.log("纵向滚动后可点选月末依赖箭头，最末日期和余量区间均可点按放大");
} finally {
  Date.now = realNow;
  await browser?.close();
  server.closeAllConnections();
  server.close();
  db.close();
}
