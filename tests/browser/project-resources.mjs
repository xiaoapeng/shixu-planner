import { signIn } from "../session-client.mjs";
import assert from "node:assert/strict";
import { once } from "node:events";
import { connect } from "../../portable/sqlite.mjs";
import { makeServer } from "../../portable/server.mjs";

const { chromium } = await import(
  process.env.PLAYWRIGHT_MODULE || "playwright"
);
const db = connect(":memory:");
assert.equal((await db.one("PRAGMA database_list")).file, "");
const server = makeServer(db);
let browser;
const errors = [];
try {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const url =
    "http://127.0.0.1:" +
    server.address().port +
    "/?group=demo&project=alpha&view=effort";
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
  const page = async (width, readOnly = false) => {
    const p = await browser.newPage({
      viewport: { width, height: 860 },
      isMobile: width < 600,
      hasTouch: width < 600,
    });
    p.setDefaultTimeout(5000);
    p.on("pageerror", (e) => errors.push(e.message));
    // UI-only permission fixture. API writes are independently checked server side.
    if (readOnly)
      await p.route("**/api/plan", async (route) => {
        const response = await route.fetch();
        const json = await response.json();
        if (json.me) {
          json.me = { ...json.me, manager: false, projects: [] };
          // A legal phase ID may coincide with an inherited JS key.
          const project = json.data.projects[0];
          const overhead = project.overheads[0];
          delete overhead.rates[project.phases[0].id];
          project.phases[0].id = "constructor";
        }
        await route.fulfill({ response, json });
      });
    await signIn(p, server);
    await p.goto(url);
    await p.locator(".resourceReport").waitFor();
    return p;
  };
  const btn = (p, name) => p.getByRole("button", { name, exact: true });
  const p = await page(1380);
  const shot = async (client, name) => {
    if (process.env.SHIXU_STAGE === "people")
      await client.screenshot({ path: "work/people-" + name + ".png" });
  };
  await shot(p, "overview");
  const click = (name) => btn(p, name).click();
  const dialog = p.locator("dialog[open]");
  const metric = p.locator(".demandMetrics > div").first();
  const save = async (name = "保存") => {
    const request = p.waitForResponse(
      (r) =>
        r.url().endsWith("/api/plan") &&
        r.request().postDataJSON()?.op === "save",
    );
    await btn(dialog, name).click();
    const response = await request;
    const result = await response.json();
    assert.equal(response.status(), 200, result.error);
    await dialog.waitFor({ state: "hidden" });
    return result.data.projects[0].overheads ?? [];
  };
  const fit = async (p, selector) => {
    for (const node of await p.locator(selector).all())
      assert.ok(
        await node.evaluate((e) => e.scrollWidth <= e.clientWidth + 1),
        selector + " 溢出",
      );
  };
  assert.match(await metric.innerText(), /59 人日/);
  await p.getByLabel("人力统计范围").selectOption("a");
  assert.match(await metric.innerText(), /17 人日/);
  await p.getByLabel("人力统计范围").selectOption("");
  await p.locator(".resourceStates button").nth(3).click();
  assert.equal(await p.locator(".tableWrap tbody tr").count(), 2);
  await click("公共投入");
  await click("添加公共投入");
  await dialog.getByLabel("事项名称").fill("联调例会");
  await dialog.getByLabel("需求角色").fill("后端工程师");
  const plotOf = (form) => form.locator(".reservationPlot");
  const phase = (form, name) => btn(form, "选择阶段 " + name);
  await phase(dialog, "设计开发").click();
  assert.equal(await dialog.getByLabel("覆盖范围").inputValue(), "phase");
  assert.equal(await dialog.getByLabel("项目阶段").inputValue(), "alphas1");
  await btn(dialog, "全周期").click();
  assert.equal(await dialog.getByLabel("覆盖范围").inputValue(), "project");
  await phase(dialog, "设计开发").press("Enter");
  await dialog.getByLabel("每日投入率滑杆").press("ArrowRight");
  assert.equal(await dialog.getByLabel("每日投入率（%）").inputValue(), "11");
  await dialog.getByLabel("每日投入率（%）").fill("20");
  assert.match(await dialog.locator(".overheadPreview").innerText(), /1 人日/);
  const [meeting] = await save();
  assert.equal(meeting.phaseId, "alphas1");
  assert.equal(meeting.rate, 0.2);
  assert.equal(meeting.scope, "phase");
  await click("人力总览");
  assert.match(await metric.innerText(), /60 人日/);
  await click("角色缺口");
  assert.match(await p.locator(".tableWrap").innerText(), /后端工程师/);
  await p.locator("summary").first().click();
  assert.match(await p.locator("details").first().innerText(), /2027-01-11/);
  await click("待分配");
  await btn(p, "联调例会").waitFor();
  await click("月度波形");
  await click("按角色");
  await click("月均人数");
  assert.match(await p.locator(".waveCaption").innerText(), /月均 2.381 人/);
  await shot(p, "wave");
  const plot = p.locator(".waveStack").first();
  assert.ok((await plot.boundingBox()).height >= 150, "月度峰值应填满绘图区");
  const heights = await plot
    .locator("span")
    .evaluateAll((nodes) =>
      nodes.reduce((sum, node) => sum + node.getBoundingClientRect().height, 0),
    );
  assert.ok(
    Math.abs(heights - (await plot.boundingBox()).height) < 1,
    "各角色堆叠高度与月度总量一致",
  );
  await click("按成员");
  assert.match(await p.locator(".waveDetails").innerText(), /待分配/);
  await click("按类型");
  await click("人月");
  assert.match(await p.locator(".waveDetails").innerText(), /0.046 人月/);
  await click("公共投入");
  await click("联调例会");
  await dialog.getByLabel("投入方式").selectOption("fixed");
  await plotOf(dialog).scrollIntoViewIfNeeded();
  const bounds = await plotOf(dialog).boundingBox();
  const dragTo = (day) =>
    p.mouse.move(bounds.x + ((day - 3.5) / 26) * bounds.width, bounds.y + 30);
  await dragTo(13);
  assert.match(
    await dialog.locator(".reservationCursor").innerText(),
    /2027-01-13/,
  );
  await p.mouse.down();
  await dragTo(7);
  await p.mouse.up();
  assert.equal(await dialog.getByLabel("覆盖范围").inputValue(), "custom");
  assert.equal(await dialog.getByLabel("开始日期").inputValue(), "2027-01-07");
  assert.equal(await dialog.getByLabel("结束日期").inputValue(), "2027-01-13");
  const handle = await dialog.locator('[data-edge="from"]').boundingBox();
  await p.mouse.move(handle.x + 1, handle.y + handle.height / 2);
  await p.mouse.down();
  await dragTo(6);
  await p.mouse.up();
  assert.equal(await dialog.getByLabel("开始日期").inputValue(), "2027-01-06");
  assert.equal(await dialog.getByLabel("结束日期").inputValue(), "2027-01-13");
  assert.match(await dialog.locator(".overheadPreview").innerText(), /1 人日/);
  await dialog.getByLabel("开始日期").fill("2027-01-04");
  await dialog.getByLabel("结束日期").fill("2027-01-04");
  await dialog.getByLabel("总工作量").fill("1.01");
  await dialog.getByLabel("负责人").selectOption("p0");
  assert.match(
    await dialog.locator(".overheadPreview").innerText(),
    /至少缺 0.01 人日/,
  );
  assert.match(
    await dialog.locator(".overheadPreview").innerText(),
    /1 个工作日超载/,
  );
  await shot(p, "fixed");
  const [fixed] = await save();
  assert.equal(fixed.days, 1.01);
  assert.equal(fixed.rate, undefined);
  assert.equal(fixed.phaseId, undefined);

  const mobile = await page(320);
  for (const name of [
    "人力总览",
    "特性投入",
    "月度波形",
    "角色缺口",
    "待分配",
    "公共投入",
  ]) {
    await btn(mobile, name).tap();
    await fit(mobile, "html, .resourceReport, .tableWrap");
    if (name === "月度波形") {
      const chart = await mobile.locator(".monthlyPlot").first().boundingBox();
      assert.ok(
        chart && chart.y + chart.height < 800,
        "320px 下月度波形的绘图区应完整露出，不能被底栏挡住",
      );
    }
    await shot(mobile, name);
  }
  await btn(mobile, "联调例会").tap();
  const form = mobile.locator("dialog[open]");
  await fit(mobile, "dialog[open]");
  await plotOf(form).scrollIntoViewIfNeeded();
  const phoneBox = await plotOf(form).boundingBox();
  const tapDate = (day) =>
    plotOf(form).tap({
      position: { x: ((day - 3.5) / 26) * phoneBox.width, y: 28 },
    });
  await tapDate(12);
  assert.ok(await btn(form, "保存").isDisabled());
  await btn(form, "取消选取").tap();
  assert.equal(await form.getByLabel("开始日期").inputValue(), "2027-01-04");
  assert.ok(await btn(form, "保存").isEnabled());
  await tapDate(12);
  await tapDate(8);
  assert.equal(await form.getByLabel("开始日期").inputValue(), "2027-01-08");
  assert.equal(await form.getByLabel("结束日期").inputValue(), "2027-01-12");
  assert.equal(await form.getByLabel("总工作量").inputValue(), "1.01");
  await tapDate(9);
  await tapDate(10);
  await form.getByText(/没有工作日，无法分摊/).waitFor();
  assert.equal(await form.getByLabel("覆盖范围").inputValue(), "custom");
  assert.equal(await btn(form, "保存").isDisabled(), true);
  await phase(form, "联调测试").tap();
  assert.equal(await form.getByLabel("项目阶段").inputValue(), "alphas2");
  // Drag a range on the phone. A cancelled gesture must preserve the
  // original phase link, not just its dates.
  await plotOf(form).evaluate((el) => el.scrollIntoView({ block: "center" }));
  const finger = await mobile.context().newCDPSession(mobile);
  const rect = await plotOf(form).boundingBox();
  const touch = (type, day) =>
    finger.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: day
        ? [
            {
              x: rect.x + ((day - 3.5) / 26) * rect.width,
              y: rect.y + 35,
            },
          ]
        : [],
    });
  for (const end of ["touchCancel", "touchEnd"]) {
    await touch("touchStart", 7);
    await touch("touchMove", 16);
    await form
      .locator(".reservationCaption")
      .filter({ hasText: "2027-01-07 至 2027-01-16" })
      .waitFor();
    await touch(end);
    if (end === "touchCancel") {
      await form
        .locator(".reservationCaption")
        .filter({ hasText: "2027-01-18 至 2027-01-24" })
        .waitFor();
      assert.equal(await form.getByLabel("覆盖范围").inputValue(), "phase");
    }
  }
  await finger.detach();
  assert.equal(await form.getByLabel("开始日期").inputValue(), "2027-01-07");
  assert.equal(await form.getByLabel("结束日期").inputValue(), "2027-01-16");
  await form.getByLabel("投入方式").selectOption("phases");
  await form.getByLabel("需求分析投入率（%）").fill("35");
  const toggle = btn(form, "切换阶段 需求分析");
  await toggle.tap();
  assert.equal(await form.getByLabel("需求分析投入率（%）").inputValue(), "0");
  await toggle.tap();
  assert.equal(await form.getByLabel("需求分析投入率（%）").inputValue(), "35");
  await fit(mobile, "dialog[open]");
  await shot(mobile, "phone");
  await btn(form, "取消").tap();
  await mobile
    .getByRole("alertdialog")
    .getByRole("button", { name: "继续编辑" })
    .tap();
  await form.locator("[data-draft]").waitFor();
  await click("联调例会");
  await dialog.getByLabel("投入方式").selectOption("phases");
  await dialog.getByLabel("上线交付投入率（%）").fill("0");
  const [phased] = await save();
  assert.equal(phased.scope, "project");
  assert.equal(Object.hasOwn(phased.rates, "alphas3"), false);
  assert.equal(phased.from, undefined);
  assert.equal(phased.days, undefined);
  await form.getByText(/组版本已更新/).waitFor({ timeout: 12000 });
  assert.equal(await toggle.isDisabled(), true);
  assert.equal(await btn(form, "保存").isDisabled(), true);
  assert.equal(await form.getByLabel("需求分析投入率（%）").inputValue(), "35");
  await btn(form, "放弃草稿并载入最新版").tap();
  await mobile
    .getByRole("alertdialog")
    .getByRole("button", { name: "放弃修改" })
    .tap();
  assert.equal(await form.getByLabel("上线交付投入率（%）").inputValue(), "0");
  await mobile.close();
  const reader = await page(390, true);
  await btn(reader, "公共投入").tap();
  assert.equal(await btn(reader, "添加公共投入").count(), 0);
  await btn(reader, "联调例会").tap();
  assert.equal(await reader.getByLabel("事项名称").isDisabled(), true);
  await reader.getByRole("img", { name: /^只读，逐日投入/ }).waitFor();
  assert.equal(await btn(reader, "切换阶段 需求分析").isDisabled(), true);
  assert.equal(
    await reader.getByLabel("需求分析投入率（%）").inputValue(),
    "0",
  );
  assert.equal(await btn(reader.locator("dialog"), "保存").count(), 0);
  await reader.close();
  await click("联调例会");
  await btn(dialog, "删除").click();
  assert.deepEqual(await save("确认删除"), []);
  assert.deepEqual(errors, []);
  console.log(
    "项目人力分支、岗位缺口、月度波形、公共投入、移动端草稿与只读权限通过",
  );
} finally {
  await browser?.close();
  server.closeAllConnections();
  server.close();
  db.close();
}
