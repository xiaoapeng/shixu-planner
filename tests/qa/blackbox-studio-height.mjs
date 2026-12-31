import assert from "node:assert/strict";
import { once } from "node:events";
import { connect } from "../../portable/sqlite.mjs";
import { makeServer } from "../../portable/server.mjs";
import { sample } from "../../src/domain/sample.ts";
import { signIn } from "../session-client.mjs";

const { chromium } = await import(
  process.env.PLAYWRIGHT_MODULE || "playwright"
);
const db = connect(":memory:");
assert.equal((await db.one("PRAGMA database_list")).file, "");
const server = makeServer(db);
const now = new Date("2026-12-27T03:00:00Z"),
  realNow = Date.now;
Date.now = () => now.getTime();
let browser;
try {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const origin = "http://127.0.0.1:" + server.address().port;
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
  const page = await browser.newPage({
    viewport: { width: 1400, height: 860 },
    hasTouch: true,
  });
  page.setDefaultTimeout(5500);
  const errors = [];
  page.on("pageerror", (err) => errors.push(err.message));
  await page.clock.setFixedTime(now);
  await signIn(page, server);
  const call = async (op, params = {}) => {
    const res = await page.request.post(origin + "/api/plan", {
      headers: { origin, "x-shixu": "1" },
      data: { op, group: "demo", ...params },
    });
    assert.equal(res.status(), 200, await res.text());
    return res.json();
  };
  const data = sample(),
    project = data.projects[0];
  data.projects = [project];
  data.calendar = {};
  project.features = project.features.slice(0, 1);
  project.features[0].tasks = [
    "信号定义",
    "车控接口",
    "上电自检",
    "故障上报",
    "台架准备",
    "整车联调",
    "回归测试",
    "3C 认证跟踪",
  ].map((name, i) => ({
    id: "studio" + i,
    name,
    owner: "",
    start: "",
    rate: 1,
    days: [1, 1, 1.1, 0.8, 1.1, 1, 1, 2][i],
  }));
  await call("save", {
    data,
    revision: (await call("read")).revision,
    action: "沉浸排期样例",
    planning: true,
    resources: true,
    featureTree: true,
    dualDelivery: true,
    dependencyTree: true,
    phaseDependencies: true,
    phaseDeadlines: true,
    studio: true,
  });
  const button = (name, root = page) =>
    root.getByRole("button", { name, exact: true });
  const dialog = page.getByRole("dialog", { name: "沉浸排期", exact: true });
  const row = (n) => dialog.locator('[data-studio-task="studio' + n + '"]');
  const drag = async (a, b) => {
    const x = await a.boundingBox(),
      y = await b.boundingBox();
    assert.ok(x && y);
    await page.mouse.move(x.x + x.width / 2, x.y + x.height / 2);
    await page.mouse.down();
    await page.mouse.move(y.x + y.width / 2, y.y + y.height / 2, { steps: 9 });
    await page.mouse.up();
  };
  await page.goto(origin);
  await button("沉浸排期").click();
  await dialog.waitFor();
  assert.equal(await dialog.locator("[data-studio-task]").count(), 8);
  await row(7).locator(".studioPick").click();
  await button("设为固定投入", dialog).click();
  await dialog.getByLabel("固定投入负责人").selectOption("p2");
  await dialog.getByLabel("固定开始日期").fill("2027-01-04");
  await dialog.getByLabel("固定结束日期").fill("2027-01-29");
  await dialog.getByLabel("每工作日投入（人日）").fill("0.1");
  await button("应用固定投入", dialog).click();
  await row(7).locator(".studioFixed").waitFor();
  await drag(row(2).locator(".studioPick"), row(4).locator(".studioPick"));
  await button("分给周宁", dialog).click();
  await drag(
    dialog.locator(".studioHandle").first(),
    dialog.locator('[data-studio-day="2027-01-08"]'),
  );
  await row(2).locator(".studioBar:not(.ghost)").waitFor();

  await row(2).locator(".studioName").click();
  if (await dialog.getByText("特性详情", { exact: true }).isVisible())
    await page.keyboard.press("Escape");
  assert.deepEqual(errors, []);
  for (const [width, height] of [
    [1280, 720],
    [320, 568],
    [390, 844],
    [568, 320],
    [740, 360],
    [812, 375],
    [844, 390],
    [896, 414],
  ]) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(200);
    const available = await row(2).evaluate((el) => {
      const x =
        el.querySelector(".studioName").getBoundingClientRect().left + 4;
      let space = 0;
      for (let y = 0; y < innerHeight; y++)
        if (document.elementFromPoint(x, y)?.closest("[data-studio-task]"))
          space++;
      return { space, row: el.getBoundingClientRect().height };
    });
    const date = await dialog
      .getByLabel("批次起点")
      .evaluate((el) => [el.value, el.clientWidth, el.scrollWidth]);
    console.log(width, height, available, date);
    assert.equal(date[0], "2027-01-08");
    assert.ok(date[1] >= 120, "批次起点需完整可读 " + width);
    assert.ok(
      available.space >= available.row,
      "任务区至少可容纳一行 " + width,
    );
  }
} finally {
  await browser?.close();
  server.closeAllConnections();
  server.close();
  db.close();
  Date.now = realNow;
}
