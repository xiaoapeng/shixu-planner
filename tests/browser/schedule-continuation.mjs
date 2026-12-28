import assert from "node:assert/strict";
import { once } from "node:events";
import { signIn } from "../session-client.mjs";
import { makeServer } from "../../portable/server.mjs";
import { connect } from "../../portable/sqlite.mjs";
const { chromium } = await import(
  process.env.PLAYWRIGHT_MODULE || "playwright"
);
const db = connect(":memory:"),
  server = makeServer(db);
const read = () => db.one("select revision, data from teams where id='demo'");
let browser;
try {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
    hasTouch: true,
  });
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.clock.setFixedTime(new Date("2026-12-28T04:00:00Z"));
  await signIn(page, server);
  await page.goto(
    "http://127.0.0.1:" + server.address().port + "/?group=demo&project=alpha",
  );
  const ruler = page.locator(".timeRuler");
  await ruler.waitFor();
  const seed = await read();
  const data = JSON.parse(seed.data);
  const project = data.projects[0];
  const task = (id, name, start, days, person) => ({
    id,
    name,
    start,
    days,
    rate: 1,
    owner: data.people[person].id,
  });
  Object.assign(project, {
    from: "2027-01-04",
    to: "2027-02-22",
    rootTasks: [],
    overheads: [],
    phases: [
      {
        id: "continuation-p0",
        name: "研发与验证",
        date: "2027-01-04",
        color: 0,
      },
      { id: "continuation-p1", name: "交付", date: "2027-02-18", color: 2 },
    ],
    marks: [
      { id: "continuation-m0", name: "方案确认", date: "2027-01-08", color: 1 },
      { id: "continuation-m1", name: "发布验收", date: "2027-02-18", color: 1 },
    ],
    features: [
      {
        id: "core",
        name: "平台研发",
        color: 0,
        tasks: [
          task("main", "核心系统研发", "2027-01-04", 36, 0),
          task("design", "架构设计", "2027-01-04", 3, 1),
          task("review", "方案评审", "2027-01-07", 2, 1),
        ],
      },
      {
        id: "integration",
        name: "接口联调",
        color: 1,
        tasks: [
          task("api", "接口定义", "2027-01-05", 4, 2),
          task("test", "联调验收", "2027-02-18", 3, 2),
        ],
      },
      {
        id: "launch",
        name: "上线准备",
        color: 2,
        tasks: [
          task("runbook", "交付文档", "2027-02-18", 2, 3),
          task("publish", "版本发布", "2027-02-22", 1, 3),
        ],
      },
    ],
  });
  data.projects = [project];
  data.calendar = {};
  const reply = await page.evaluate(
    async (body) => {
      const res = await fetch("/api/plan", {
        method: "POST",
        headers: { "content-type": "application/json", "x-shixu": "1" },
        body: JSON.stringify(body),
      });
      return res.ok ? "ok" : await res.text();
    },
    {
      op: "save",
      group: "demo",
      data,
      revision: seed.revision,
      planning: true,
      featureTree: true,
      resources: true,
      phaseDependencies: true,
      dualDelivery: true,
      phaseDeadlines: true,
    },
  );
  assert.equal(reply, "ok");
  await page.reload();
  const btn = (name) => page.getByRole("button", { name, exact: true });
  await btn("全局").click();
  await page.getByLabel("显示休息日").check();
  const bar = (id) => page.locator('[data-rel-row="' + id + '"] .bar');
  const main = bar("main");
  const full = await main.boundingBox();
  const before = await read();
  const label = await main.getAttribute("aria-label");
  assert.match(label, /2027-01-04 至 2027-02-22/);
  const totals = async () =>
    (await page.locator(".sheet footer").innerText()).match(
      /共 [0-9]+ 个执行项[\s\S]*?总计 [0-9]+ 人日/,
    )[0];
  const summary = await totals();
  assert.match(summary, /总计 51 人日/);
  const gap = page.locator(".gapToggle.continuing");
  const toggle = btn("折叠空档");
  await toggle.click();
  await gap.waitFor();
  assert.match(
    await gap.getAttribute("aria-label"),
    /持续.*2027-01-09.*2027-02-17.*40.*核心系统研发/,
  );
  assert.equal(await page.locator(".gapToggle").count(), 1);
  assert.equal(await page.locator(".continuedRange").count(), 1);
  assert.equal(await page.locator(".timeTicks > span").count(), 11);
  assert.equal(await totals(), summary);
  const checkAlignment = async () => {
    const mark = await main.locator(".continuedRange").boundingBox();
    const header = await gap.boundingBox();
    const row = await main.boundingBox();
    const scale = await ruler.boundingBox();
    assert.ok(
      Math.abs(mark.x - header.x) < 1 &&
        Math.abs(mark.width - header.width) < 1,
    );
    assert.ok(row.x < mark.x && row.x + row.width > mark.x + mark.width);
    assert.ok(Math.abs(row.width - scale.width) < 6);
    assert.ok(
      Math.abs((await bar("test").boundingBox()).x - header.x - header.width) <
        4,
    );
  };
  await checkAlignment();
  await gap.press("Enter");
  assert.equal(await main.getAttribute("aria-label"), label);
  assert.deepEqual(await main.boundingBox(), full);
  await toggle.click();
  await page.locator('[data-rel-row="core"] .featureName').click();
  assert.equal(await main.count(), 0);
  assert.equal(await gap.count(), 1);
  await page.locator('[data-rel-row="core"] .featureName').click();
  await checkAlignment();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForFunction(
    () =>
      document.querySelector(".matrix:not([data-columns]) .timeRuler")
        ?.clientWidth >= 144,
  );
  await checkAlignment();
  await gap.tap();
  assert.equal(await gap.count(), 0);
  assert.equal(await main.getAttribute("aria-label"), label);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.locator(".matrix[data-columns]").waitFor();
  await toggle.click();
  await checkAlignment();
  // Only the pointer determines which period to reveal. A quick release does not save.
  const dragIn = async () => {
    const b = await bar("publish").boundingBox();
    const g = await gap.boundingBox();
    const y = b.y + b.height / 2;
    await page.mouse.move(b.x + 6, y);
    await page.mouse.down();
    await page.mouse.move(g.x + g.width / 2, y, { steps: 6 });
    await page
      .locator(".gapCountdown")
      .filter({ hasText: "持续排期" })
      .waitFor();
    return y;
  };
  await dragIn();
  await page.mouse.up();
  assert.deepEqual(await read(), before);
  assert.equal(await gap.count(), 1);
  const y = await dragIn();
  await gap.waitFor({ state: "detached" });
  const axis = await ruler.boundingBox();
  await page.mouse.move(axis.x + (axis.width * 21.5) / 50, y);
  await page.locator(".dragTip").filter({ hasText: "1/25" }).waitFor();
  assert.deepEqual(await read(), before);
  const saved = page.waitForResponse(
    (r) =>
      r.url().endsWith("/api/plan") &&
      r.request().postDataJSON()?.op === "save",
  );
  await page.mouse.up();
  assert.ok((await saved).ok());
  const after = await read();
  const expected = JSON.parse(before.data);
  expected.projects[0].features[2].tasks[1].start = "2027-01-25";
  assert.deepEqual(
    JSON.parse(after.data),
    expected,
    "只允许被拖动的执行项改变日期",
  );
  assert.equal(after.revision, before.revision + 1);
  await page.getByRole("button", { name: "撤销", exact: true }).last().click();
  await page.locator(".toast").filter({ hasText: "撤销上次修改" }).waitFor();
  assert.deepEqual(JSON.parse((await read()).data), JSON.parse(before.data));
  assert.deepEqual(errors, []);
  console.log(
    "持续 50 天、保留首尾、跨月标识、分组、触屏、拖入、单次保存和撤销通过",
  );
} finally {
  await browser?.close();
  server.closeAllConnections();
  server.close();
  db.close();
}
