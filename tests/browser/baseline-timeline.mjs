import assert from "node:assert/strict";
import { once } from "node:events";
import { signIn } from "../session-client.mjs";
import { makeServer } from "../../portable/server.mjs";
import { connect } from "../../portable/sqlite.mjs";
import { owner } from "../../portable/factory.mjs";
import { handle } from "../../src/server/service.ts";

const { chromium } = await import(
  process.env.PLAYWRIGHT_MODULE || "playwright"
);
const db = connect();
const server = makeServer(db);
let browser;
try {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
  const url =
    "http://127.0.0.1:" + server.address().port + "/?group=demo&project=alpha";
  let revision;
  const request = async (op, data, extra = {}) => {
    const response = await handle(
      db,
      owner,
      {
        op,
        group: "demo",
        revision,
        data,
        planning: true,
        resources: true,
        dualDelivery: true,
        featureTree: true,
        dependencyTree: true,
        ...extra,
      },
      "",
    );
    const value = await response.json();
    assert.equal(response.status, 200, value.error);
    revision = value.revision;
    return value;
  };
  const { data } = await request("read");
  const p = data.projects[0],
    f = p.features[0],
    t = f.tasks[0];
  // The original snapshot has a rest day on Friday. Do not use the
  // subsequently modified calendar when comparing it with Monday.
  data.calendar["2027-01-08"] = false;
  t.days = 5;
  t.delivery = { repair: 1, unit: "work", testDays: 1, strategy: "parallel" };
  t.delivery.releaseBaseline = "2027-01-12";
  t.baseline = "2027-01-18";
  f.baseline = "2027-01-19";
  await request("save", data, { viewer: owner.id, restorePlan: true });
  const original = revision;
  const initial = await browser.newPage();
  await signIn(initial, server);
  await initial.goto(url);
  await initial.locator('[data-rel-row="at0"] .childName').waitFor();
  assert.equal(await initial.locator(".basePin").count(), 0);
  assert.doesNotMatch(
    await initial
      .locator('[data-rel-row="at0"] .planLabel')
      .getAttribute("title"),
    /基线|延期/,
  );
  await initial.close();
  delete data.calendar["2027-01-08"];
  t.start = "2027-01-05";
  await request("save", data);
  const baseline = revision;
  t.start = "2027-01-06";
  f.tasks.push({
    id: "newcode",
    name: "新增项目任务",
    owner: "",
    days: 1,
    rate: 1,
    start: "2027-01-06",
  });
  p.review = { original, baseline };
  await request("save", data);
  const unchanged = revision;
  for (const width of [1280, 320]) {
    const page = await browser.newPage({
      viewport: { width, height: 810 },
      isMobile: width === 320,
      hasTouch: width === 320,
    });
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await signIn(page, server);
    await page.goto(url);
    const row = (id) => page.locator('[data-rel-row="' + id + '"]');
    const button = (name, scope = page) =>
      scope.getByRole("button", { name, exact: true });
    const dialog = page.locator("dialog[open]");
    await button("全局").click();
    await row(t.id)
      .locator(".releaseComparison .basePin")
      .waitFor({ state: "attached" });
    const comparison = page.getByLabel("时间轴对比基线");
    assert.equal(await comparison.inputValue(), "approved");
    assert.match(
      await row(t.id).locator(".planLabel").getAttribute("title"),
      /准出基线 2027-01-08.*延期 1 工作日.*基线 2027-01-11.*延期 1 工作日/,
    );
    assert.match(await row("newcode").innerText(), /基线后新增/);
    assert.equal(await row("newcode").locator(".basePin").count(), 0);
    if (process.env.BASELINE_SCREEN)
      await page.screenshot({ path: "work/basetime-" + width + ".png" });
    assert.deepEqual(
      await row(t.id).evaluate((el) => {
        const rect = el.getBoundingClientRect();
        return [...el.querySelectorAll(".planName,.varianceMeta")]
          .filter((x) => {
            const bounds = x.getBoundingClientRect();
            return (
              bounds.top < rect.top ||
              bounds.bottom > rect.bottom ||
              x.scrollWidth > x.clientWidth + 1
            );
          })
          .map((x) => x.innerText);
      }),
      [],
      "双节点名称、准出与交付偏差必须在行内可见",
    );
    await comparison.selectOption("original");
    assert.match(
      await row(t.id).locator(".planLabel").getAttribute("title"),
      /准出基线 2027-01-07.*延期 1 工作日.*基线 2027-01-11.*延期 1 工作日/,
    );
    assert.equal(
      await page
        .locator(".toolbar")
        .evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
      true,
    );
    assert.equal(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 1,
      ),
      true,
    );
    await row(t.id).locator(".childName").click();
    await dialog.locator(".dualGates").waitFor();
    assert.equal(await dialog.getByLabel(/基线/).count(), 0);
    assert.match(await dialog.locator(".dualGates").innerText(), /基线 1\/8/);
    await button("取消", dialog).click();
    await row(f.id).locator(".more").click();
    assert.equal(await dialog.getByLabel("基线交期").count(), 0);
    await button("取消", dialog).click();
    await button("基线").click();
    await dialog.waitFor();
    assert.equal(await dialog.getByRole("button", { name: /补齐/ }).count(), 0);
    const archive = dialog.locator(".blArchive");
    await archive.locator("summary").click();
    assert.match(await archive.innerText(), /开发准出 2027-01-12/);
    assert.match(await archive.innerText(), /完整交付 2027-01-18/);
    await dialog.locator("header button").first().click();
    await button("项目复盘").click();
    await button("基线管理").click();
    await dialog.getByLabel("查找特性").fill(t.name);
    await dialog
      .locator(".blRecord")
      .getByText(t.name, { exact: true })
      .first()
      .waitFor();
    if (process.env.BASELINE_SCREEN)
      await page.screenshot({
        path: "work/promise-release/manager-" + width + ".png",
      });
    await button("立项 V" + original, dialog).click();
    await dialog.getByText("基线 2027-01-07", { exact: true }).waitFor();
    await dialog.locator("header button").first().click();
    const check = await request("read");
    assert.equal(check.revision, unchanged);
    const stored = check.data.projects[0].features[0];
    assert.equal(stored.baseline, "2027-01-19");
    assert.equal(stored.tasks[0].baseline, "2027-01-18");
    assert.equal(stored.tasks[0].delivery.releaseBaseline, "2027-01-12");
    assert.deepEqual(errors, []);
    await page.close();
  }
  console.log("项目基线 · 双阶段、历史日历、只读切换、新增及手机布局通过");
} finally {
  await browser?.close();
  server.closeAllConnections();
  server.close();
  db.close();
}
