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
  const origin = "http://127.0.0.1:" + server.address().port;
  browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH,
    headless: true,
  });
  const p = await browser.newPage({
    viewport: { width: 1320, height: 940 },
    hasTouch: true,
  });
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  p.setDefaultTimeout(4500);
  await signIn(p, server);
  await p.clock.setFixedTime(new Date("2027-02-01T00:00:00Z"));
  // Expand only the in-memory planning fixture. January keeps the standard
  // cross-project conflicts. Two independent roles peak together in April.
  await p.route("**/api/plan", async (route) => {
    const response = await route.fetch();
    const json = await response.json();
    if (json.data?.projects) {
      const [a, b] = json.data.projects;
      const task = (id, role, start, days) => ({
        id,
        name: role + "增援",
        owner: "",
        role,
        start,
        days,
        rate: 1,
      });
      a.to = b.to = "2027-09-30";
      a.rootTasks = [
        // Unassigned effort counts in full, even when a member with the
        // matching role is free or the task has no role yet.
        { ...task("exa", "安全开发", "2027-04-06", 3), role: "前端工程师" },
        { ...task("exd", "待定岗位", "2027-04-06", 0.25), role: "" },
        task("exc", "固件移植", "2027-07-08", 1),
      ];
      b.rootTasks = [task("exb", "芯片设计", "2027-04-07", 2)];
      json.data.projects.push({
        id: "empty",
        name: "无缺口项目",
        from: "2027-01-01",
        to: "2027-05-31",
        features: [],
        rootTasks: [],
        phases: [],
        marks: [],
      });
      json.me = { ...json.me, manager: false, projects: [] };
    }
    await route.fulfill({ response, json });
  });
  const btn = (name) => p.getByRole("button", { name, exact: true });
  const trend = p.getByRole("region", { name: "缺口趋势" });
  const periods = trend.locator(".waveScroll button");
  const caption = trend.locator(".trendCaption");
  const shot = async (name) => {
    if (process.env.SHIXU_STAGE === "gaptrend")
      await trend.screenshot({
        path: "work/gaptrend-release/" + name + ".png",
      });
  };
  const fit = async () =>
    assert.ok(
      await trend.evaluate(
        (el) =>
          el.scrollWidth <= el.clientWidth + 1 &&
          el.getBoundingClientRect().right <= innerWidth + 1,
      ),
    );
  await p.goto(origin + "/?group=demo&project=alpha&view=effort");
  await btn("人力缺口").click();
  await trend.waitFor();
  assert.equal(await periods.count(), 9);
  assert.match(await caption.innerText(), /2027-04[\s\S]*3\.25 人日/);
  await periods.first().click();
  assert.match(await caption.innerText(), /4.49 人日/);
  await periods.first().press("ArrowRight");
  assert.match(await caption.innerText(), /2027-02[\s\S]*已排期任务无缺口/);
  await btn("季度").click();
  assert.equal(await periods.count(), 3);
  assert.match(await caption.innerText(), /2027-Q1[\s\S]*4.49 人日/);
  await btn("人力管理").click();
  await btn("人力缺口").click();
  assert.match(await caption.innerText(), /2027-04[\s\S]*5\.25 人日/);
  assert.match(await trend.innerText(), /2027-04-07[^\n]*2 人/);
  await fit();
  assert.ok(
    await trend
      .locator(".trendHighlights i")
      .first()
      .evaluate((el) => el.getBoundingClientRect().width >= 8),
  );
  const daily = trend.getByRole("slider", { name: "逐日缺口" });
  await trend.getByRole("button", { name: /最近缺口/ }).click();
  assert.match(
    await daily.getAttribute("aria-valuetext"),
    /2027-04-06.*1\.25 人.*未指派 1\.25/,
  );
  await daily.press("ArrowRight");
  assert.match(await daily.getAttribute("aria-valuetext"), /2027-04-07.*2 人/);
  await daily.press("End");
  assert.match(
    await daily.getAttribute("aria-valuetext"),
    /2027-04-30.*已排期任务无缺口/,
  );
  await trend.getByRole("button", { name: /全周期单日峰值/ }).click();
  assert.match(await daily.getAttribute("aria-valuetext"), /2027-04-07.*2 人/);
  await shot("months");
  await btn("季度").click();
  assert.match(await caption.innerText(), /2027-Q2[\s\S]*5\.25 人日/);
  await shot("quarters");
  await trend.locator(".trendSources > summary").click();
  const list = trend.locator(".trendDays");
  await list
    .getByText(/安全开发增援/)
    .first()
    .waitFor();
  const details = await list.innerText();
  assert.equal(details.match(/安全开发增援/g)?.length, 1);
  assert.equal(details.match(/芯片设计增援/g)?.length, 1);
  assert.match(details, /车联服务平台/);
  assert.match(details, /待定岗位增援/);
  await trend.getByRole("button", { name: "仅看选中日" }).click();
  assert.doesNotMatch(await list.innerText(), /待定岗位增援/);
  await daily.press("ArrowLeft");
  assert.match(await list.innerText(), /待定岗位增援/);
  assert.doesNotMatch(await list.innerText(), /芯片设计增援/);
  await trend.getByRole("button", { name: "查看本期全部" }).click();
  assert.match(await list.innerText(), /芯片设计增援/);
  await p
    .context()
    .grantPermissions(["clipboard-read", "clipboard-write"], { origin });
  await btn("复制汇报摘要").click();
  await p.getByText("已复制", { exact: true }).waitFor();
  assert.match(
    await p.evaluate(() => navigator.clipboard.readText()),
    /2027-Q2[\s\S]*5\.25 人日[\s\S]*2027-04-07[\s\S]*2 人/,
  );
  await p.setViewportSize({ width: 320, height: 800 });
  await fit();
  await btn("月度").tap();
  await periods.nth(6).tap();
  assert.match(await caption.innerText(), /2027-07[\s\S]*1 人日/);
  await fit();
  await daily.tap({ position: { x: 2, y: 25 } });
  assert.match(await daily.getAttribute("aria-valuetext"), /2027-07-01/);
  await btn("季度").tap();
  assert.match(await caption.innerText(), /2027-Q3/);
  await btn("月度").tap();
  await trend.scrollIntoViewIfNeeded();
  await shot("phone");
  await p.getByLabel("筛选项目").selectOption("beta");
  assert.match(await caption.innerText(), /2027-04[\s\S]*2 人日/);
  await fit();
  const filter = p.getByLabel("筛选项目");
  await filter.selectOption("gamma");
  assert.match(await trend.innerText(), /缺口仅涉及过往排期/);
  await filter.selectOption("empty");
  assert.equal(await periods.count(), 5);
  await periods.last().tap();
  assert.match(await caption.innerText(), /2027-05.*已排期任务无缺口/);
  assert.equal(await daily.count(), 0);
  await fit();
  assert.deepEqual(errors, []);
  console.log(
    "只读项目与全组缺口趋势、月季联动、峰值来源、复制、键盘和 320px 触摸通过",
  );
} finally {
  await browser?.close();
  server.closeAllConnections();
  server.close();
  db.close();
}
