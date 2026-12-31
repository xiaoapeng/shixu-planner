import assert from "node:assert/strict";
import { once } from "node:events";
import { makeServer } from "../../portable/server.mjs";
import { connect } from "../../portable/sqlite.mjs";
import { signIn } from "../session-client.mjs";

const { chromium } = await import(
  process.env.PLAYWRIGHT_MODULE || "playwright"
);
const db = connect(":memory:");
assert.equal((await db.one("PRAGMA database_list")).file, "");
const server = makeServer(db);
let browser;
try {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const url = "http://127.0.0.1:" + server.address().port;
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
  const page = await browser.newPage({
    viewport: { width: 1360, height: 920 },
    hasTouch: true,
  });
  page.setDefaultTimeout(5000);
  await page.clock.setFixedTime(new Date("2026-12-27T03:00:00Z"));
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await signIn(page, server);
  const read = async () => {
    const r = await page.request.post(url + "/api/plan", {
      headers: { origin: url, "x-shixu": "1" },
      data: { op: "read", group: "demo" },
    });
    assert.equal(r.status(), 200);
    return r.json();
  };
  const button = (name, scope = page) =>
    scope.getByRole("button", { name, exact: true });
  const dialog = page.locator("dialog[open]");
  const row = (id) => page.locator('[data-tree-id="' + id + '"]');
  const openTask = async (id) => {
    await row(id).locator(".childName").click();
    assert.equal(await dialog.locator(".phaseFields").count(), 0);
    await button("依赖", dialog).click();
  };
  const lag = dialog.getByLabel("首段开始后工作日", { exact: true });
  const advance = dialog.getByLabel("末段结束前工作日", { exact: true });
  const impact = dialog.filter({ has: page.locator(".impact") });
  const submit = () => button("保存", dialog).click();
  const commit = async (review = false) => {
    const done = page.waitForResponse(
      (r) =>
        r.url().endsWith("/api/plan") &&
        r.request().postDataJSON()?.op === "save",
    );
    if (review)
      await button(review === true ? "仅保存原修改" : review, impact).click();
    else await submit();
    const r = await done;
    assert.equal(r.request().postDataJSON().phaseDeadlines, true);
    assert.equal(r.status(), 200);
    await dialog.waitFor({ state: "hidden" });
    return (await read()).data.projects[0];
  };
  await page.goto(url);
  await button("特性树").click();
  const untouched = await read();
  const more = () => button("更多设置", dialog).click();
  const tile = (id) => dialog.locator('[data-band-phase="' + id + '"]');
  await openTask("at1");
  assert.equal(
    await dialog.locator(".dependencyFields .phaseFields").count(),
    1,
  );
  assert.equal(
    await dialog
      .getByLabel("添加前置项")
      .locator('option[value="alphas0"]')
      .count(),
    0,
  );
  await button("按树多选", dialog).click();
  await dialog.getByLabel("搜索前置项").fill("需求分析");
  assert.match(await dialog.innerText(), /暂无匹配的特性/);
  await button("完成选择", dialog).click();

  await dialog.getByLabel("添加前置项").selectOption("at0");
  await tile("alphas0").click();
  await tile("alphas1").click();
  await more();
  await advance.fill("2");
  await submit();
  await impact.waitFor();
  assert.match(await impact.innerText(), /避开人力冲突需再顺延.*阶段截止/);
  const avoid = impact.getByRole("checkbox", {
    name: "顺延时避开全组人力冲突",
  });
  await avoid.uncheck();
  assert.match(await impact.innerText(), /1 项可顺延/);
  assert.match(await impact.innerText(), /2027-01-13/);
  await avoid.check();
  assert.match(await impact.innerText(), /0 项可顺延/);
  await button("返回调整", impact).click();
  await button("取消", dialog).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "放弃修改" })
    .click();
  assert.equal((await read()).revision, untouched.revision);
  console.log("避开人力冲突将超期时，仍可选择按期交付并核对超载");
  await openTask("at0");
  await tile("alphas1").click();
  await tile("alphas0").click();
  assert.equal(
    await dialog.locator("[data-band-phase][aria-pressed=true]").count(),
    2,
  );
  assert.match(
    await dialog.locator(".bandStatus").innerText(),
    /2027-01-04[\s\S]*2027-01-17/,
  );
  await page.keyboard.press("Control+z");
  assert.equal(await tile("alphas0").getAttribute("aria-pressed"), "false");
  assert.equal(await tile("alphas1").getAttribute("aria-pressed"), "true");
  await tile("alphas0").press("Space");
  await more();
  assert.equal(await dialog.locator(".bandAdvanced input").count(), 2);
  assert.equal(await dialog.locator(".bandAdvanced select").count(), 0);
  assert.match(
    await dialog.locator(".bandChoice").innerText(),
    /需求分析 → 设计开发/,
  );
  await lag.fill("2");
  await advance.fill("1");
  assert.match(
    await dialog.locator(".bandStatus").innerText(),
    /2027-01-06[\s\S]*2027-01-15/,
  );
  await lag.fill("10");
  assert.match(
    await dialog.locator(".phaseFields").innerText(),
    /最早开工晚于最晚交付/,
  );
  await button("投入排期", dialog).click();
  const beforeInvalid = (await read()).revision;
  await submit();
  await lag.waitFor();
  assert.equal((await read()).revision, beforeInvalid);
  assert.equal(await lag.inputValue(), "10");
  await lag.fill("0");
  await advance.fill("0");
  if (process.env.SHIXU_STAGE === "phaseux")
    await dialog
      .locator(".phaseFields")
      .screenshot({ path: "work/phaseux-release/desktop.png" });
  const pair = (await commit()).features[0].tasks[0];
  assert.deepEqual(pair.phaseDeadline, { id: "alphas1", advance: 0 });
  assert.deepEqual(pair.predecessors, [{ id: "alphas0", type: "SS", lag: 0 }]);
  await page.reload();
  await button("特性树").click();
  await openTask("at0");
  assert.equal(
    await dialog.locator("[data-band-phase][aria-pressed=true]").count(),
    2,
  );
  await button("投入排期", dialog).click();
  const summary = dialog.locator(".phaseSummary");
  assert.ok(
    (await summary.innerText()).includes("智能座舱 2.0 / 需求分析 → 智能座舱 2.0 / 设计开发"),
  );
  await summary.click();
  await tile("alphas1").click();
  await more();
  assert.equal(await lag.inputValue(), "0");
  assert.equal(await advance.inputValue(), "0");
  await advance.fill("1");
  const initial = await commit();
  const first = initial.features[0].tasks[0];
  assert.deepEqual(first.phaseDeadline, { id: "alphas0", advance: 1 });
  assert.equal(first.predecessors[0].type, "SS");
  await button("时间轴").click();
  await button("全局").click();
  const timeline = page.locator('[data-rel-row="at0"] .bar');
  await timeline.waitFor();
  const initialState = await read();
  {
    const b = await timeline.boundingBox();
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width * 0.79, b.y + b.height / 2, {
      steps: 8,
    });
    await page.mouse.up();
    await impact.waitFor();
    const text = await impact.innerText();
    assert.match(text, /阶段截止.*2027-01-07.*2027-01-08.*超期 1 个工作日/);
    assert.equal((await read()).revision, initialState.revision);
  }
  await button("返回调整", impact).click();
  await impact.waitFor({ state: "hidden" });
  assert.deepEqual((await read()).data, initialState.data);
  console.log("时间轴手动拖动超期一天，确认前不写入，取消后保持原计划");
  await page.reload();
  await button("特性树").click();
  await openTask("at0");
  await more();
  assert.equal(await lag.inputValue(), "0");
  assert.equal(await advance.inputValue(), "1");
  const version = (await read()).revision;
  await advance.fill("2");
  await submit();
  await impact.waitFor();
  assert.match(
    await impact.innerText(),
    /账号体系设计.*阶段截止.*需求分析.*2027-01-06.*2027-01-07.*超期 1 个工作日/,
  );
  assert.equal((await read()).revision, version);
  await button("返回调整", impact).click();
  await impact.waitFor({ state: "hidden" });
  assert.equal(await advance.inputValue(), "2");
  assert.deepEqual((await read()).data.projects[0], initial);
  await submit();
  await impact.waitFor();
  const changed = await commit(true);
  first.phaseDeadline.advance = 2;
  assert.deepEqual(changed, initial, "保留风险后只能修改截止约束");
  await button("排期工具").click();
  assert.match(await dialog.innerText(), /1 项未完成任务超出阶段截止/);
  await button("查看风险", dialog).click();
  assert.match(await dialog.innerText(), /预计 1 项超出阶段截止/);
  await button("关闭", dialog.locator("footer")).click();
  console.log("同一阶段同时约束开始与交付，刷新和手动超期确认通过");

  // A summary cannot move its descendants past their own phase deadlines.
  await row("a").locator(".more").click();
  await dialog.locator(".summaryDependencies>summary").click();
  await tile("alphas2").click();
  const beforeParent = await read();
  await submit();
  await dialog.locator(".saveFailure").waitFor();
  assert.match(
    await dialog.locator(".saveFailure").innerText(),
    /账号体系设计.*最早开工.*最晚交付/,
  );
  assert.equal(await impact.count(), 0);
  assert.deepEqual((await read()).data, beforeParent.data);
  await tile("alphas2").click();
  await button("取消", dialog).click();
  await openTask("at0");
  await button("清除本级阶段", dialog).click();
  await commit();
  console.log("上级阶段导致下级无可选日期时保留草稿，提示冲突节点且不写入");
  await row("a").locator(".more").click();
  await page.setViewportSize({ width: 320, height: 760 });
  await dialog.locator(".summaryDependencies>summary").tap();
  await dialog.getByLabel("阶段所属项目").selectOption("beta");
  await tile("betas1").tap();
  await tile("betas2").tap();
  assert.equal(
    await dialog.locator("[data-band-phase][aria-pressed=true]").count(),
    2,
  );
  assert.match(
    await dialog.locator(".bandStatus").innerText(),
    /2027-01-09[\s\S]*2027-01-24/,
  );
  assert.ok(
    await dialog
      .locator(".phaseBand")
      .evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
  );
  await more();
  await button("首段开始后增加一天", dialog).tap();
  await advance.fill("2");
  assert.match(
    await dialog.locator(".bandStatus").innerText(),
    /2027-01-11[\s\S]*2027-01-21/,
  );
  if (process.env.SHIXU_STAGE === "phaseux") {
    await dialog
      .locator(".phaseFields")
      .screenshot({ path: "work/phaseux-release/mobile.png" });
    await page.screenshot({ path: "work/phaseux-release/phone-dialog.png" });
  }
  await button("清除本级阶段", dialog).tap();
  assert.equal(
    await dialog.locator("[data-band-phase][aria-pressed=true]").count(),
    0,
  );
  await tile("betas2").tap();
  await tile("betas3").tap();
  await more();
  await lag.fill("1");
  await advance.fill("1");
  assert.ok(
    await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
  );
  await submit();
  await impact.waitFor();
  assert.match(
    await impact.innerText(),
    /继承「智能座舱 2.0 \/ 用户与账号」.*车联服务平台 \/ 项目阶段 \/ 联调测试.*间隔 1 个工作日.*2027-01-19/,
  );
  await impact.getByRole("radio", { name: /仅保存原修改/ }).check();
  const inherited = await commit("保留风险并保存");
  assert.deepEqual(inherited.features[0].phaseDeadline, {
    id: "betas3",
    advance: 1,
  });
  assert.deepEqual(inherited.features[0].predecessors, [
    { id: "betas2", lag: 1, type: "SS" },
  ]);
  await openTask("at2");
  const source = dialog
    .locator(".relInherited")
    .filter({ hasText: "继承的阶段截止" });
  assert.match(await source.innerText(), /车联服务平台.*上线交付/);
  assert.match(await source.innerText(), /在「用户与账号」修改/);
  assert.ok(
    await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
  );
  await source.getByRole("button", { name: /在「用户与账号」修改/ }).tap();
  const related = dialog.filter({ has: page.locator(".relatedEditor") });
  assert.match(
    await related.locator(".bandChoice").innerText(),
    /联调测试 → 上线交付/,
  );
  assert.equal(await related.getByLabel("首段开始后工作日").inputValue(), "1");
  await related.getByLabel("末段结束前工作日", { exact: true }).fill("2");
  await button("保存并返回", related).tap();
  await related.waitFor({ state: "hidden" });
  assert.match(await source.innerText(), /2027-01-27/);
  assert.equal(
    (await read()).data.projects[0].features[0].phaseDeadline.advance,
    2,
  );
  await button("取消", dialog).tap();
  console.log("320px 跨项目汇总阶段截止和下级继承通过");

  await page.setViewportSize({ width: 1360, height: 920 });
  await openTask("dt1");
  await tile("alphas0").click();
  await tile("alphas1").click();
  await more();
  await advance.fill("7");
  assert.equal(await advance.inputValue(), "7");
  const linked = await commit();
  assert.deepEqual(linked.features[3].tasks[1].phaseDeadline, {
    id: "alphas1",
    advance: 7,
  });
  const before = await read();
  await button("排期工具").click();
  await button("设置自动排期").click();
  await dialog
    .getByRole("checkbox", { name: "选择执行项 车况同步服务", exact: true })
    .check();
  await button("预览排期").click();
  const blocked = dialog.locator('[data-auto-task="dt1"]');
  assert.match(await blocked.innerText(), /暂不安排/);
  assert.match(
    await blocked.innerText(),
    /阶段截止.*设计开发.*2027-01-07.*2027-01-08/,
  );
  assert.equal(await button(/确认排期/, dialog).count(), 0);
  await button("关闭", dialog).click();
  await button("时间轴").click();
  await button("全局").click();
  await page.locator('[data-rel-phase="alphas1"]').click();
  await button("删除", dialog).click();
  assert.match(await dialog.innerText(), /车况同步服务.*阶段截止/);
  assert.ok(await button("确认删除", dialog).isDisabled());
  const after = await read();
  assert.equal(after.revision, before.revision);
  assert.deepEqual(after.data, before.data);
  assert.deepEqual(errors, []);
  console.log("自动排期禁止超过截止日期，阶段删除保护通过");
  await button("取消", dialog).click();
  // Many phases can place an existing selection beyond the initial scroll window.
  const { data, revision } = await read();
  const q = data.projects[0];
  q.to = "2027-12-31";
  delete q.features[0].phaseDeadline;
  delete q.features[0].predecessors;
  for (let i = 1; i <= 8; i++)
    q.phases.push({
      id: "extra" + i,
      name: i === 8 ? "上线交付" : "开发阶段第" + i + "期验收及上线",
      date: "2027-12-" + String(i + 10),
      color: i % 8,
    });
  q.features[0].tasks[0].predecessors = [{ id: "extra7", lag: 0, type: "SS" }];
  q.features[0].tasks[0].phaseDeadline = { id: "extra8", advance: 0 };
  const long = await page.request.post(url + "/api/plan", {
    headers: { origin: url, "x-shixu": "1" },
    data: {
      op: "save",
      group: "demo",
      data,
      revision,
      action: "测试长阶段",
      phaseDependencies: true,
      phaseDeadlines: true,
      workSummary: true,
      dependencyTree: true,
      resources: true,
      featureTree: true,
      dualDelivery: true,
      planning: true,
    },
  });
  assert.equal(long.status(), 200);
  await page.setViewportSize({ width: 320, height: 760 });
  await page.reload();
  await button("特性树").click();
  await openTask("at0");
  await tile("extra8").waitFor();
  assert.ok(
    await dialog.locator(".phaseBand").evaluate(async (el) => {
      await new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(resolve)),
      );
      const r = el.getBoundingClientRect();
      const selected = [...el.querySelectorAll("button[aria-pressed=true]")];
      const fits = [...el.querySelectorAll("button")].every((tile) => {
        const rect = tile.getBoundingClientRect();
        const range = document.createRange();
        range.selectNodeContents(tile.querySelector("small"));
        const dates = range.getBoundingClientRect();
        return (
          dates.left >= rect.left + 1 &&
          dates.right <= rect.right - 1 &&
          dates.bottom <= rect.bottom - 1
        );
      });
      return (
        fits &&
        selected.length === 2 &&
        selected.every(
          (b) =>
            b.getBoundingClientRect().top >= r.top - 1 &&
            b.getBoundingClientRect().bottom <= r.bottom + 1 &&
            b.getBoundingClientRect().left >= r.left - 1 &&
            b.getBoundingClientRect().right <= r.right + 1,
        )
      );
    }),
    "打开手机编辑器时应能直接看到已选的末两段",
  );
  assert.deepEqual(errors, []);
  console.log("320px 长项目已选阶段自动进入视野");
} finally {
  await browser?.close();
  server.closeAllConnections();
  server.close();
  db.close();
}
