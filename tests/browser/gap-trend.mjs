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
  let supplyFixture = false;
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
      if (supplyFixture) {
        // Two people, each available for just one day per month. In January B
        // double-books one person and has another 0.25 unassigned. Only one
        // day of capacity is occupied outside A, but all of B counts for the group.
        const days = ["2027-01-04", "2027-02-01", "2027-03-01"];
        json.data.calendar = {};
        json.data.people = json.data.people.slice(0, 2).map((person) => ({
          ...person,
          rate: 0,
          windows: days.map((day) => ({ from: day, to: day, rate: 1 })),
        }));
        const booking = (id, start) => ({
          ...task(id, "外部", start, 1),
          owner: json.data.people[0].id,
        });
        json.data.projects = [a, b].map((project) => ({
          ...project,
          from: "2027-01-01",
          to: "2027-03-31",
          features: [],
          phases: [],
          marks: [],
          overheads: [],
          rootTasks:
            project === a
              ? [
                  task("a1", "本期", days[0], 1),
                  task("a2", "本期", days[0], 0.5),
                  task("a3", "本期", days[1], 1),
                  task("a4", "本期", days[2], 0.25),
                  task("a5", "待排", "", 21.75),
                ]
              : [
                  ...days.map((day, i) => booking("b" + i, day)),
                  booking("b3", days[0]),
                  task("b4", "外部", days[0], 0.25),
                  task("b5", "待排", "", 43.5),
                ],
        }));
      }
      json.me = { ...json.me, manager: false, projects: [] };
    }
    await route.fulfill({ response, json });
  });
  const btn = (name) => p.getByRole("button", { name, exact: true });
  const trend = p.getByRole("region", { name: "缺口趋势" });
  const periods = trend.locator(".waveScroll button");
  const caption = trend.locator(".trendCaption");
  const shot = async (name) => {
    if (process.env.SHIXU_STAGE === "gaptrend") {
      const size = p.viewportSize();
      if (size.width < 500) await p.setViewportSize({ ...size, height: 1800 });
      await p.evaluate(() => getSelection()?.removeAllRanges());
      await p.waitForTimeout(200);
      await trend.screenshot({
        path: "work/gaptrend-release/" + name + ".png",
      });
      if (size.width < 500) await p.setViewportSize(size);
    }
  };
  const currentYear = async () => {
    assert.equal(await periods.count(), 12);
    assert.match(await periods.first().innerText(), /^2026-10/);
    assert.match(await periods.last().innerText(), /^2027-09/);
    const current = periods.nth(4);
    assert.equal(await current.getAttribute("aria-current"), "date");
    assert.match(await current.innerText(), /2027-02.*本月/s);
    assert.equal(await current.getAttribute("aria-pressed"), "true");
    const delta = await current.evaluate((el) => {
      const rect = el.getBoundingClientRect();
      const area = el.parentElement.getBoundingClientRect();
      return rect.left + rect.width / 2 - area.left - area.width * 0.375;
    });
    assert.ok(Math.abs(delta) < 2, "本月位置偏差 " + delta + "px");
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
  await currentYear();
  await shot("project-months");
  for (const width of [940, 1920, 1320]) {
    await p.setViewportSize({ width, height: 940 });
    await currentYear();
    const full = await periods
      .first()
      .evaluate(
        (el) =>
          el.parentElement.scrollWidth <= el.parentElement.clientWidth + 1,
      );
    assert.equal(full, true, "电脑端完整展示12个月 " + width);
  }
  await btn("上一年").click();
  assert.match(await periods.first().innerText(), /^2025-10/);
  await btn("下一年").click();
  await currentYear();
  await btn("下一年").click();
  assert.match(await periods.last().innerText(), /^2028-09/);
  await btn("回到本月").click();
  await currentYear();
  await periods.nth(6).click();
  assert.match(
    await caption.innerText(),
    /2027-04[\s\S]*排期缺口\s*0\.149 人月/,
  );
  assert.doesNotMatch(await trend.innerText(), /平均缺口|工作日平均/);
  await periods.nth(3).click();
  assert.match(await caption.innerText(), /排期缺口\s*0\.206 人月/);
  await shot("project-conflict");
  await periods.nth(3).press("ArrowRight");
  assert.match(await caption.innerText(), /2027-02[\s\S]*已排期任务无缺口/);
  await btn("季度").click();
  assert.equal(await periods.count(), 3);
  assert.match(
    await caption.innerText(),
    /2027-Q1[\s\S]*排期缺口\s*0\.206 人月/,
  );
  await btn("人力管理").click();
  await btn("人力缺口").click();
  await currentYear();
  await trend.getByRole("button", { name: /最近缺口/ }).click();
  assert.match(
    await caption.innerText(),
    /2027-04[\s\S]*排期缺口\s*0\.241 人月/,
  );
  assert.match(await trend.innerText(), /2027-04-07[^\n]*0\.092 人月/);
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
    /2027-04-06.*0\.057 人月.*未指派 0\.057/,
  );
  await daily.press("ArrowRight");
  assert.match(
    await daily.getAttribute("aria-valuetext"),
    /2027-04-07.*0\.092 人月/,
  );
  await daily.press("End");
  assert.match(
    await daily.getAttribute("aria-valuetext"),
    /2027-04-30.*已排期任务无缺口/,
  );
  await trend.getByRole("button", { name: /全周期单日峰值/ }).click();
  assert.match(
    await daily.getAttribute("aria-valuetext"),
    /2027-04-07.*0\.092 人月/,
  );
  await shot("months");
  await btn("季度").click();
  assert.match(
    await caption.innerText(),
    /2027-Q2[\s\S]*排期缺口\s*0\.241 人月/,
  );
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
  const safety = list.locator('[data-task-id="exa"]');
  await safety.locator(".gapDaily > summary").click();
  await safety.locator(".gapDayRow small").first().waitFor();
  assert.match(
    await safety.innerText(),
    /当日全组同岗位未指派 0.046 人月，余量/,
  );
  assert.doesNotMatch(await safety.innerText(), /人日/);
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
  const summary = await p.evaluate(() => navigator.clipboard.readText());
  assert.match(summary, /2027-Q2[\s\S]*排期缺口\s*0\.241 人月/);
  assert.match(summary, /供需差额[^\n]*人月/);
  assert.match(summary, /全组总人力 [0-9.]+ 人月.*空闲人力 [0-9.]+ 人月/);
  assert.match(summary, /2027-04-07[^\n]*0\.092 人月/);
  assert.doesNotMatch(summary, /平均缺口|工作日平均/);
  await p.setViewportSize({ width: 320, height: 800 });
  await fit();
  await btn("月度").tap();
  await btn("回到本月").tap();
  await currentYear();
  await periods.nth(9).tap();
  assert.match(
    await caption.innerText(),
    /2027-07[\s\S]*排期缺口\s*0\.046 人月/,
  );
  await fit();
  await daily.tap({ position: { x: 2, y: 25 } });
  assert.match(await daily.getAttribute("aria-valuetext"), /2027-07-01/);
  await btn("季度").tap();
  assert.match(await caption.innerText(), /2027-Q3/);
  await btn("月度").tap();
  await trend.scrollIntoViewIfNeeded();
  await shot("phone");
  await p.getByLabel("筛选项目").selectOption("beta");
  await currentYear();
  await trend.getByRole("button", { name: /最近缺口/ }).tap();
  assert.match(
    await caption.innerText(),
    /2027-04[\s\S]*排期缺口\s*0\.092 人月/,
  );
  await fit();
  const filter = p.getByLabel("筛选项目");
  await filter.selectOption("gamma");
  assert.match(await trend.innerText(), /缺口仅涉及过往排期/);
  await filter.selectOption("empty");
  await currentYear();
  await trend.locator(".waveScroll").evaluate((el) => {
    el.scrollLeft = el.scrollWidth;
  });
  await btn("回到本月").tap();
  await currentYear();
  await btn("全周期").tap();
  assert.equal(await periods.count(), 5);
  await periods.last().tap();
  assert.match(await caption.innerText(), /2027-05[\s\S]*已排期任务无缺口/);
  assert.equal(await daily.count(), 0);
  await fit();
  supplyFixture = true;
  await p.goto(origin + "/?group=demo&project=alpha&view=effort");
  await btn("人力缺口").tap();
  // Reference values are in days. Convert *after* aggregation, independently
  // of the production formatter, and compare both the chart and the detail.
  const months = (days) => Number((days / 21.75).toFixed(3)) + "人月";
  async function checkPeriod(index, key, gap, available, demand) {
    const column = periods.nth(key.includes("-Q") ? index : index + 3);
    await column.tap();
    assert.equal(await column.getAttribute("aria-pressed"), "true");
    const delta = available - demand;
    const signed = (delta > 0 ? "+" : "") + months(delta);
    const net = column.locator(".trendNet");
    assert.equal(
      await net.getAttribute("data-direction"),
      String(Math.sign(delta)),
    );
    const bar = await net.locator(":scope > span").boundingBox();
    const axis = await net.boundingBox();
    if (!delta) assert.equal(bar.height, 0);
    else {
      assert.ok(bar.height > 0);
      const midpoint = axis.y + axis.height / 2;
      if (delta < 0) assert.ok(Math.abs(bar.y - midpoint) < 1);
      else if (key.includes("-Q"))
        assert.ok(Math.abs(bar.y + bar.height - axis.y - axis.height) < 1);
      else assert.ok(Math.abs(bar.y + bar.height - midpoint) < 1);
    }
    const detail = await caption.innerText();
    const idle = key.includes("-Q") ? 3 : 1;
    const total = 2 * idle;
    const project = available < total;
    const number = (n) => months(n).slice(0, -2);
    assert.equal(
      await column.locator(".trendCapacity").innerText(),
      number(total),
    );
    assert.equal(await column.locator(".trendIdle").innerText(), number(idle));
    assert.equal(
      await column.locator(".trendDemand").innerText(),
      number(demand),
    );
    const split = await column
      .locator(".trendAllocation > i")
      .evaluateAll((parts) =>
        parts.map((el) =>
          Math.round(
            (100 * el.getBoundingClientRect().width) /
              el.parentElement.getBoundingClientRect().width,
          ),
        ),
      );
    assert.deepEqual(split, project ? [0, 50, 50] : [50, 0, 50]);
    assert.match(
      await trend.locator(".trendUndated").innerText(),
      project ? /未排需求\s*1 人月/ : /未排需求\s*3 人月/,
    );
    for (const value of [await column.getAttribute("aria-label"), detail]) {
      const text = value.replaceAll("−", "-").replace(/\s/g, "");
      assert.ok(text.includes(key), text);
      assert.ok(text.includes("全组总人力" + months(total)), text);
      assert.ok(text.includes("空闲人力" + months(idle)), text);
      assert.ok(text.includes("已排需求" + months(demand)), text);
      assert.ok(text.includes("排期缺口" + months(gap)), text);
      if (delta) assert.ok(text.includes("供需差额" + signed), text);
      else assert.match(text, /供需差额(?:0人月|[^0-9]*平衡)/);
    }
    const text = detail.replace(/\s/g, "");
    assert.ok(text.includes("可用" + months(available)), text);
    assert.ok(text.includes("需求" + months(demand)), text);
    await fit();
  }
  await checkPeriod(0, "2027-01", 1.5, 1, 1.5);
  await shot("project-phone");
  assert.match(
    await caption.innerText(),
    /其他项目占用 0.046 人月.*0.011 人月 未指派.*0.046 人月 超出个人可用量/,
  );
  assert.match(await caption.innerText(), /历史供需不足/);
  assert.doesNotMatch(await caption.innerText(), /建议评估增援/);
  await checkPeriod(1, "2027-02", 1, 1, 1);
  await checkPeriod(2, "2027-03", 0.25, 1, 0.25);
  await trend.getByRole("button", { name: /人力最紧张/ }).tap();
  assert.match(await caption.innerText(), /2027-01/);
  await btn("季度").tap();
  await checkPeriod(0, "2027-Q1", 2.75, 3, 2.75);
  assert.match(await caption.innerText(), /全组仍有不足/);
  await btn("人力管理").tap();
  await btn("人力缺口").tap();
  await checkPeriod(0, "2027-01", 2.75, 2, 3.75);
  await trend.locator(".trendSources > summary").tap();
  const overloaded = list.locator('[data-task-id="b3"]');
  await overloaded.locator(".gapDaily > summary").tap();
  await overloaded.locator(".gapDayRow small").first().waitFor();
  assert.match(
    await overloaded.innerText(),
    /当日共排 0.092 人月.*涉及 车联服务平台/,
  );
  await trend.locator(".trendSources > summary").tap();
  await p.setViewportSize({ width: 940, height: 1100 });
  await shot("group-signs");
  await p.setViewportSize({ width: 320, height: 800 });
  await checkPeriod(1, "2027-02", 1, 2, 2);
  await checkPeriod(2, "2027-03", 0.25, 2, 1.25);
  await btn("季度").tap();
  await checkPeriod(0, "2027-Q1", 4, 6, 7);
  await filter.selectOption("alpha");
  await checkPeriod(0, "2027-Q1", 2.75, 3, 2.75);
  await btn("复制汇报摘要").tap();
  await p.getByText("已复制", { exact: true }).waitFor();
  const report = await p.evaluate(() => navigator.clipboard.readText());
  assert.match(report, /全组总人力 0\.276 人月.*空闲人力 0\.138 人月/);
  assert.match(report, /已排需求 0\.126 人月/);
  assert.match(report, /全周期未排需求 1 人月/);
  await trend.locator(".trendUndated").tap();
  assert.equal(await p.getByLabel("筛选风险").inputValue(), "undated");
  assert.equal(await p.locator(".gapStageRow").count(), 1);
  // Even if the entire schedule falls outside the year, quick links must
  // still find every gap and return to the current year.
  await p.clock.setFixedTime(new Date("2025-06-15T00:00:00Z"));
  await p.goto(origin + "/?group=demo&project=alpha&view=effort");
  await btn("人力缺口").tap();
  assert.match(await caption.innerText(), /2025-06/);
  await trend.getByRole("button", { name: /最近缺口/ }).tap();
  assert.match(await caption.innerText(), /2027-01/);
  assert.equal(await periods.count(), 12);
  assert.match(await periods.nth(4).innerText(), /^2027-01/);
  await btn("回到本月").tap();
  assert.match(await caption.innerText(), /2025-06/);
  await btn("季度").tap();
  assert.equal(await periods.count(), 1);
  assert.match(await caption.innerText(), /2027-Q1/);
  assert.deepEqual(errors, []);
  console.log(
    "只读项目和全组人月双趋势、跨项目占用、正负平衡、月季联动、峰值来源、复制、键盘和 320px 触摸通过",
  );
} finally {
  await browser?.close();
  server.closeAllConnections();
  server.close();
  db.close();
}
