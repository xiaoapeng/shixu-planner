import assert from "node:assert/strict";
import { once } from "node:events";
import { signIn } from "../session-client.mjs";
import { makeServer } from "../../portable/server.mjs";
import { connect } from "../../portable/sqlite.mjs";
const { chromium } = await import(
  process.env.PLAYWRIGHT_MODULE || "playwright"
);
const db = connect(":memory:");
const server = makeServer(db);
let browser;
try {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
    hasTouch: true,
  });
  page.setDefaultTimeout(4000);
  const errors = [],
    writes = [];
  page.on("pageerror", (e) => errors.push(e.message));
  let marks = [];
  await signIn(page, server);
  await page.route("**/api/plan", async (route) => {
    const op = route.request().postDataJSON()?.op;
    if (op === "save") {
      writes.push(route.request().postDataJSON());
      return route.continue();
    }
    const response = await route.fetch(),
      json = await response.json();
    if (json.data?.projects) {
      const project = json.data.projects[0],
        f = project.features[0];
      Object.assign(project, {
        from: "2027-01-04",
        to: "2027-04-13",
        phases: [],
        marks,
        overheads: [],
        rootTasks: [],
        features: [f],
      });
      f.tasks = ["2027-01-04", "2027-04-09"].map((start, i) => ({
        id: "part" + i,
        name: i ? "终验" : "启动",
        days: i ? 3 : 5,
        rate: 1,
        start,
        owner: json.data.people[0].id,
      }));
      json.data.projects = [project];
      json.data.calendar = {};
    }
    await route.fulfill({ response, json });
  });
  const btn = (name) => page.getByRole("button", { name, exact: true });
  await page.goto(
    "http://127.0.0.1:" + server.address().port + "/?group=demo&project=alpha",
  );
  await btn("全局").click();
  await page.getByLabel("显示休息日").check();
  const bar = page.locator('[data-rel-row="part1"] .bar');
  const before = await bar.boundingBox();
  const toggle = btn("折叠空档");
  await toggle.click();
  const gap = page.locator(".gapToggle");
  await gap.waitFor();
  assert.match(
    await gap.getAttribute("aria-label"),
    /2027-01-09.*2027-04-08.*90/,
  );
  const gapLabel = await gap.getAttribute("aria-label");
  await btn("项目人力").click();
  await btn("时间轴").click();
  await gap.waitFor();
  assert.equal(await gap.getAttribute("aria-label"), gapLabel, "切回保留折叠区间");
  assert.ok((await bar.boundingBox()).width > before.width * 6);
  assert.equal(await page.locator(".phaseRow,.markRow").count(), 2);
  const ruler = page.locator(".timeRuler");
  const compare = async () => {
    const r = await ruler.boundingBox(),
      g = await gap.boundingBox(),
      b = await bar.boundingBox();
    assert.ok(Math.abs(g.x + g.width - b.x) < 4, "空档右边应紧接真实排期");
    assert.ok(Math.abs(b.x + b.width - r.x - r.width) < 4);
  };
  await compare();
  const box = await gap.boundingBox(),
    b = await bar.boundingBox();
  await page.mouse.move(b.x + 8, b.y + b.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + 8 - box.width * 6, b.y + b.height / 2, {
    steps: 6,
  });
  await page.locator(".dragTip").filter({ hasText: "1/4" }).waitFor();
  await page.mouse.move(box.x + 8, b.y + b.height / 2, { steps: 6 });
  await page.mouse.up();
  assert.deepEqual(writes, [], "不能将任务误排到空档首日");
  await gap.press("Enter");
  await gap.waitFor({ state: "detached" });
  assert.equal((await bar.boundingBox()).x, before.x);
  await toggle.click();
  await gap.waitFor();
  await page.locator('.timeTicks > span[title^="2027-04-09"]').click();
  await page.getByRole("group", { name: "2027-04-09 添加" }).waitFor();
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 390, height: 800 });
  // The media query applies before ResizeObserver updates both column widths.
  await page.waitForFunction(() => {
    const axis = document.querySelector(".timeRuler");
    const matrix = axis.closest(".matrix");
    const total = parseFloat(matrix.style.getPropertyValue("--total"));
    return (
      axis.clientWidth >= 144 &&
      axis.clientWidth < 300 &&
      Math.abs(total - axis.clientWidth) < 1
    );
  });
  await compare();
  await gap.tap();
  assert.equal(await gap.count(), 0);
  await btn("视图").tap();
  await toggle.tap();
  await btn("视图").tap();
  const cdp = await page.context().newCDPSession(page);
  const touch = (type, x, y) =>
    cdp.send("Input.dispatchTouchEvent", {
      type: "touch" + type,
      touchPoints: x == null ? [] : [{ x, y, id: 1 }],
    });
  const mobileBar = await bar.boundingBox();
  const mobileGap = await gap.boundingBox();
  const y = mobileBar.y + mobileBar.height / 2;
  const holdOverGap = async () => {
    await touch("Start", mobileBar.x + 12, y);
    await page.locator(".dragTip").filter({ hasText: "已选中" }).waitFor();
    await touch("Move", mobileGap.x + mobileGap.width / 2, y);
    await page.locator(".gapCountdown").waitFor();
  };
  await holdOverGap();
  await touch("Cancel");
  await page.locator(".gapCountdown").waitFor({ state: "detached" });
  await holdOverGap();
  await page.waitForTimeout(1200);
  assert.equal(await gap.count(), 1);
  await gap.waitFor({ state: "detached" });
  await page.locator(".dragTip").filter({ hasText: "2/" }).waitFor();
  assert.ok(
    await page
      .locator(".matrix")
      .evaluate(
        (matrix) => parseFloat(matrix.style.getPropertyValue("--day")) >= 5,
      ),
    "拖动展开后不能在概览密度下继续改期",
  );
  const pointerDay = await ruler.evaluate(
    (axis, x) => {
      const cell = Array.from(axis.querySelectorAll(".timeTicks > span")).find(
        (el) => {
          const rect = el.getBoundingClientRect();
          return x >= rect.left && x < rect.right;
        },
      );
      return cell?.title;
    },
    mobileGap.x + mobileGap.width / 2,
  );
  assert.match(pointerDay, /^2027-02-/);
  await touch("Cancel");
  await page.locator(".dragTip").waitFor({ state: "detached" });
  assert.deepEqual(writes, []);
  // A milestone splits the empty period into independently expandable ranges.
  marks = [{ id: "review", name: "复核", date: "2027-02-10", color: 2 }];
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.reload();
  await btn("全局").click();
  await page.getByLabel("显示休息日").check();
  await toggle.click();
  await gap.nth(1).waitFor();
  const second = await gap.nth(1).getAttribute("aria-label");
  await page.locator(".mark").filter({ hasText: "复核" }).waitFor();
  await gap.first().click();
  assert.equal(await gap.count(), 1);
  assert.equal(await gap.getAttribute("aria-label"), second);
  await btn("展开全部").click();
  assert.equal(await gap.count(), 0);
  assert.deepEqual(writes, []);
  await toggle.click();
  const end = await bar.boundingBox();
  const firstGap = await gap.first().boundingBox();
  const rowY = end.y + end.height / 2;
  await page.mouse.move(end.x + end.width / 2, rowY);
  await page.mouse.down();
  const hover = () => page.mouse.move(firstGap.x + firstGap.width / 2, rowY);
  await hover();
  await page.locator(".gapCountdown").waitFor();
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await page
    .locator(".gapCountdown")
    .waitFor({ state: "detached", timeout: 600 });
  await page.mouse.up();
  assert.equal(await gap.count(), 2);
  assert.deepEqual(writes, []);
  await page.mouse.move(end.x + end.width / 2, rowY);
  await page.mouse.down();
  await hover();
  await page.locator(".gapCountdown").waitFor();
  await page.waitForTimeout(1100);
  await page.mouse.move(end.x + 10, rowY);
  await page.locator(".gapCountdown").waitFor({ state: "detached" });
  await hover();
  await page.waitForTimeout(1200);
  assert.equal(await gap.count(), 2, "离开再进入要从头计时");
  await gap.nth(1).waitFor({ state: "detached" });
  assert.equal(await gap.getAttribute("aria-label"), second);
  const r = await ruler.boundingBox();
  const pitch = r.width / 44; // 1/4–2/10, one break and 4/9–4/13
  await page.mouse.move(r.x + pitch * 7.5, rowY);
  await page.locator(".dragTip").filter({ hasText: "1/11" }).waitFor();
  const saved = page.waitForResponse(
    (response) =>
      response.url().endsWith("/api/plan") &&
      response.request().postDataJSON()?.op === "save",
  );
  await page.mouse.up();
  const response = await saved;
  assert.ok(response.ok(), (await response.json()).error);
  const plan = JSON.parse(
    (await db.one("select data from teams where id='demo'")).data,
  );
  assert.equal(plan.projects[0].features[0].tasks[1].start, "2027-01-11");
  assert.equal(writes.length, 1);
  assert.deepEqual(errors, []);
  console.log("跨月空档折叠、真实日期、拖动防误写、键盘和触屏展开通过");
} finally {
  await browser?.close();
  server.closeAllConnections();
  server.close();
  db.close();
}
