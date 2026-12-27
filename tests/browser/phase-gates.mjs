import { signIn } from "../session-client.mjs";
import { makeServer } from "../../portable/server.mjs";
import { connect } from "../../portable/sqlite.mjs";
import { once } from "node:events";
import assert from "node:assert/strict";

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
  browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH,
    headless: true,
  });
  const page = await browser.newPage({
    viewport: { width: 1440, height: 920 },
  });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.setDefaultTimeout(4500);
  const button = (name, scope = page) =>
    scope.getByRole("button", { name, exact: true });
  const dialog = page.locator("dialog[open]");
  const row = (id) => page.locator('[data-tree-id="' + id + '"]');
  const read = () =>
    page.evaluate(async () => {
      const r = await fetch("/api/plan", {
        method: "POST",
        headers: { "content-type": "application/json", "x-shixu": "1" },
        body: JSON.stringify({ op: "read", group: "demo" }),
      });
      if (!r.ok) throw Error("read " + r.status);
      return r.json();
    });
  const save = async (action, client = page) => {
    const done = client.waitForResponse(
      (r) =>
        r.url().endsWith("/api/plan") &&
        r.request().postDataJSON()?.op === "save",
    );
    await action();
    const response = await done;
    assert.equal(response.status(), 200);
    await dialog.waitFor({ state: "hidden" });
    return (await read()).data.projects[0];
  };
  const url = "http://127.0.0.1:" + server.address().port;
  await signIn(page, server);
  await page.goto(url);
  const { data, revision } = await read();
  data.projects[0].features[0].tasks[2].predecessors = [
    { id: "alphas0", type: "FS", lag: 1 },
  ];
  const seeded = await page.request.post(url + "/api/plan", {
    headers: { origin: url, "x-shixu": "1" },
    data: {
      op: "save",
      group: "demo",
      data,
      revision,
      action: "历史阶段条件",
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
  assert.equal(seeded.status(), 200);
  await page.reload();
  await button("特性树").click();
  const submit = () => button("保存", dialog).click();
  const task = async () => {
    await row("at2").locator(".childName").click();
    await button("依赖", dialog).click();
    await button("查看原有条件", dialog).click();
  };
  await task();
  const type = dialog.getByLabel("需求分析阶段条件");
  assert.equal(await type.inputValue(), "FS");
  await dialog.locator('[data-band-phase="alphas1"]').click();
  await button("取消操作", dialog).click();
  assert.equal(await type.inputValue(), "FS");
  await type.selectOption("SS");
  await type.selectOption("FS");
  await dialog.getByLabel("需求分析间隔工作日").fill("0");
  assert.equal(await dialog.getByLabel("需求分析依赖节点").count(), 0);
  const initial = await save(submit);
  assert.equal(initial.features[0].tasks[2].predecessors[0].type, "FS");
  await page.reload();
  await button("特性树").click();
  await task();
  assert.equal(await type.inputValue(), "FS");
  assert.match(await dialog.innerText(), /阶段结束 2027-01-08/);
  await button("取消", dialog).click();
  await button("时间轴").click();
  await button("全局").click();
  const stage = page.locator('[data-rel-phase="alphas0"]');
  const target = page.locator('[data-rel-row="at2"] .childName');
  const line = page.locator(".dependencyLines path").first();
  const frame = () =>
    page.evaluate(
      () =>
        new Promise((done) =>
          requestAnimationFrame(() => requestAnimationFrame(() => done())),
        ),
    );
  await target.hover();
  await line.waitFor({ state: "attached" });
  const before = await line.getAttribute("d");
  const day = await page
    .locator(".matrix")
    .evaluate((el) => el.style.getPropertyValue("--day"));
  await target.dispatchEvent("wheel", { ctrlKey: true, deltaY: -100 });
  await page.waitForFunction(
    (prev) =>
      document.querySelector(".matrix").style.getPropertyValue("--day") !==
      prev,
    day,
  );
  await frame();
  assert.ok(await target.evaluate((el) => el.matches(":hover")));
  assert.equal(await line.count(), 1, "原行仍在悬停，缩放后应保留依赖线");
  assert.notEqual(await line.getAttribute("d"), before, "缩放应重新定位连线");
  await page.locator('[data-rel-row="at1"] .childName').hover();
  await line.waitFor({ state: "detached" });
  await button("全局").click();
  await stage.hover();
  await line.waitFor({ state: "attached" });
  const ruler = page.locator(".timeRuler");
  const leftEdge = (await ruler.boundingBox()).x + 1;
  const ticks = ruler.locator(".timeTicks span");
  for (let i = 0; i < 6 && (await ticks.count()) > 5; i++) {
    await ruler.dispatchEvent("wheel", { clientX: leftEdge, deltaY: -100 });
    await frame();
  }
  assert.match(await ticks.last().getAttribute("title"), /^2027-01-08/);
  assert.equal(await line.count(), 0, "后置项在视窗外，不能误连至窗口边界");
  await button("全局").click();
  // A keyboard user can change focus while the mouse rests on another row.
  await page.locator('[data-rel-row="at1"] .childName').hover();
  await target.focus();
  await line.waitFor({ state: "attached" });
  const width = (await page.locator(".dependencyLines").boundingBox()).width;
  await page.setViewportSize({ width: 1300, height: 920 });
  await page.waitForFunction(
    (prev) =>
      document.querySelector(".dependencyLines").clientWidth < prev - 20,
    width,
  );
  await frame();
  assert.ok(await target.evaluate((el) => el === document.activeElement));
  assert.equal(await line.count(), 1, "布局变化后仍需为当前焦点绘制连线");
  assert.notEqual(await line.getAttribute("d"), before);
  await target.hover();
  await target.blur();
  await frame();
  assert.equal(await line.count(), 1, "焦点离开时保留悬停行的连线");
  await page.mouse.move(0, 0);
  await line.waitFor({ state: "detached" });
  await stage.hover();
  await line.waitFor({ state: "attached" });
  const panel = page.locator(".scroll:has(.dependencyLines)");
  const sourceY = () =>
    line.evaluate(
      (el) => el.getPointAtLength(0).matrixTransform(el.getScreenCTM()).y,
    );
  const sticky = await sourceY();
  await panel.evaluate((el) => (el.scrollTop = 45));
  await frame();
  assert.ok(await panel.evaluate((el) => el.scrollTop > 0));
  assert.ok(
    Math.abs((await sourceY()) - sticky) < 1,
    "垂直滚动后连线起点应跟随吸顶阶段",
  );
  await panel.evaluate((el) => (el.scrollTop = 0));
  await page.setViewportSize({ width: 1440, height: 920 });
  await stage.click();
  await button("删除", dialog).click();
  assert.match(await dialog.innerText(), /解除.*阶段条件[\s\S]*个人中心开发/);
  assert.ok(await button("确认删除", dialog).isDisabled());
  await button("取消", dialog).click();
  await page.locator('[data-rel-phase="alphas1"]').click();
  await dialog.getByLabel("阶段开始日期").fill("2027-01-12");
  await submit();
  const impact = page
    .locator("dialog[open]")
    .filter({ has: page.locator(".impact") });
  await impact.waitFor();
  await impact.getByRole("checkbox", { name: /避开全组/ }).uncheck();
  await impact.getByRole("radio", { name: /同时顺延/ }).check();
  assert.match(await impact.innerText(), /需求分析[\s\S]*2027-01-12/);
  const moved = await save(() => button("保存并顺延 1 项", impact).click());
  assert.equal(moved.features[0].tasks[2].start, "2027-01-12");
  const undone = await save(() => page.keyboard.press("Control+z"));
  assert.equal(undone.features[0].tasks[2].start, "2027-01-11");
  assert.equal(undone.phases[1].date, initial.phases[1].date);
  console.log("叶子阶段依赖、重载、连线、删除保护、相邻阶段改期顺延和撤销通过");
  await button("特性树").click();
  await row("a").locator(".more").click();
  await page.setViewportSize({ width: 320, height: 760 });
  await dialog.locator(".summaryDependencies>summary").click();
  await dialog.getByLabel("阶段所属项目").selectOption("beta");
  await dialog.locator('[data-band-phase="betas0"]').click();
  assert.match(await dialog.locator(".bandChoice").innerText(), /需求分析/);
  assert.ok(
    await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
  );
  if (process.env.SHIXU_STAGE === "phasegate")
    await page.screenshot({ path: "work/phasegate-release/card.png" });
  const beforeConflict = await read();
  await submit();
  await dialog.locator(".saveFailure").waitFor();
  assert.match(
    await dialog.locator(".saveFailure").innerText(),
    /个人中心开发.*最早开工 2027-01-11.*最晚交付 2027-01-08/,
  );
  assert.equal(await impact.count(), 0);
  assert.equal((await read()).revision, beforeConflict.revision);
  // Extend the parent window without discarding the child's original FS.
  await dialog.locator('[data-band-phase="betas1"]').click();
  await submit();
  await impact.waitFor();
  assert.match(await impact.innerText(), /开始继承/);
  const saved = await save(() => button("仅保存原修改", impact).click());
  assert.equal(saved.features[0].predecessors[0].id, "betas0");
  assert.equal(saved.features[0].phaseDeadline.id, "betas1");
  assert.deepEqual(
    saved.features[0].tasks[2].predecessors,
    initial.features[0].tasks[2].predecessors,
  );
  await page.setViewportSize({ width: 1440, height: 920 });
  await task();
  assert.match(
    await dialog
      .locator(".relInherited")
      .filter({ hasText: "继承的阶段条件" })
      .innerText(),
    /车联服务平台.*项目阶段.*需求分析/,
  );
  assert.deepEqual(errors, []);
  console.log("320px 自定义阶段、跨项目汇总与下级继承通过");
} finally {
  await browser?.close();
  server.closeAllConnections();
  server.close();
  db.close();
}
