import { signIn } from "../session-client.mjs";
import { makeServer } from "../../portable/server.mjs";
import { connect } from "../../portable/sqlite.mjs";
import { once } from "node:events";
import assert from "node:assert/strict";

const { chromium } = await import(
  process.env.PLAYWRIGHT_MODULE || "playwright"
);
const db = connect(":memory:"),
  server = makeServer(db);
let browser;
try {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
  const p = await browser.newPage({
    viewport: { width: 360, height: 745 },
    isMobile: true,
    hasTouch: true,
  });
  p.setDefaultTimeout(5000);
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  await signIn(p, server);
  await p.route("**/api/plan", async (route) => {
    const response = await route.fetch(),
      json = await response.json();
    if (json.data?.projects) {
      const project = json.data.projects[0];
      Object.assign(project, {
        name: "跨年样例",
        from: "2026-12-01",
        to: "2027-01-31",
        features: [],
        rootTasks: [],
        marks: [],
        phases: [
          { id: "phaseA", date: "2026-12-01", name: "立项", color: 3 },
          { id: "phaseB", date: "2027-01-04", name: "手板", color: 2 },
        ],
      });
      json.data.projects = [project];
    }
    await route.fulfill({ response, json });
  });
  const btn = (name) => p.getByRole("button", { name, exact: true });
  const scale = p.locator(".timeRuler:visible");
  const snapshot = async (name) => {
    if (process.env.SHIXU_STAGE === "rulerfix")
      await p.screenshot({ path: "work/rulerfix-release/" + name + ".png" });
  };
  const check = async () => {
    await scale.evaluate(
      () =>
        new Promise((done) =>
          requestAnimationFrame(() => requestAnimationFrame(() => done())),
        ),
    );
    const result = await scale.evaluate((el) => {
      const bounds = el.getBoundingClientRect();
      const [bands, ticks] = [".timeBands", ".timeTicks"].map((sel) =>
        el.querySelector(sel).getBoundingClientRect(),
      );
      const cells = Array.from(
        el.querySelectorAll(".timeBands > span,.timeTicks > span"),
      );
      return {
        width: bounds.width,
        years: bands.width,
        dates: ticks.width,
        stacked: Math.abs(bands.bottom - ticks.top) < 1,
        clipped: cells
          .filter((c) => c.scrollWidth > c.clientWidth + 1)
          .map((c) => c.textContent),
      };
    });
    console.log("日期表头", result);
    assert.ok(
      result.width > 0 &&
        Math.abs(result.width - result.years) < 1 &&
        Math.abs(result.width - result.dates) < 1,
      "上下两排应铺满同一时间范围",
    );
    assert.ok(result.stacked, "年份和日期应上下排列");
    assert.deepEqual(result.clipped, []);
  };
  await p.goto(
    "http://127.0.0.1:" + server.address().port + "/?group=demo&project=alpha",
  );
  await btn("全局").tap();
  await scale.locator(".timeTicks > span").first().waitFor();
  await p
    .locator(".toolbar .segments .on")
    .filter({ hasText: "全局" })
    .waitFor();
  await check();
  await snapshot("cross-year");
  assert.match(
    await scale.locator(".timeBands").innerText(),
    /2026年\s*2027年/,
  );
  assert.match(await scale.locator(".timeTicks").innerText(), /12月\s*1月/);
  const lane = await p.locator(".phaseRow .lane").boundingBox();
  const ruler = await scale.boundingBox();
  assert.ok(
    Math.abs(lane.x - ruler.x) < 1 && Math.abs(lane.width - ruler.width) < 1,
  );
  await btn("放大时间轴").tap();
  await check();
  await btn("缩小时间轴").tap();
  await check();
  await btn("月").tap();
  await check();
  await p.setViewportSize({ width: 320, height: 650 });
  await btn("全局").tap();
  await check();
  await snapshot("narrow");
  for (const width of [320, 350, 360, 361, 375, 390, 430]) {
    await p.setViewportSize({ width, height: 700 });
    const fits = await p.locator(".toolbar .datePick span").evaluate((el) => {
      const line = parseFloat(getComputedStyle(el).lineHeight);
      return (
        el.getBoundingClientRect().height <= 2 * line + 1 &&
        el.scrollWidth <= el.clientWidth + 1
      );
    });
    assert.ok(fits, width + "px 跨年范围最多占两行");
  }
  await p.setViewportSize({ width: 320, height: 650 });
  await btn("人力管理").tap();
  await btn("月").tap();
  await check();
  await snapshot("workload");
  await btn("工作日历").tap();
  const month = p.locator(".calendarPanel .month:visible").first();
  await month.waitFor();
  assert.equal(
    await month.evaluate(
      (el) => getComputedStyle(el).gridTemplateColumns.split(" ").length,
    ),
    7,
  );
  assert.deepEqual(errors, []);
  console.log("跨年空项目、手机缩放、人力表头和七列工作日历通过");
} finally {
  await browser?.close();
  server.closeAllConnections();
  server.close();
  db.close();
}
