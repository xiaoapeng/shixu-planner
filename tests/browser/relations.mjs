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
  await button("特性树").click();
  const notices = [];
  let accept = false;
  page.on("dialog", (d) => {
    notices.push(d.message());
    return accept ? d.accept() : d.dismiss();
  });
  const summary = async (id) => {
    await row(id).locator(".more").click();
    await dialog.locator(".summaryDependencies>summary").click();
  };
  const submit = () => button("保存", dialog).click();
  const close = async () => {
    const dirty = await dialog.locator("[data-draft]").count();
    await dialog.locator("header button").click();
    if (dirty)
      await page
        .getByRole("alertdialog")
        .getByRole("button", { name: accept ? "放弃修改" : "继续编辑" })
        .click();
  };
  const impact = page
    .locator("dialog[open]")
    .filter({ has: page.locator(".impact") });
  for (const [id, source, title, type, lag] of [
    ["bt1", "bt0", "地图引擎接入", "SS", "3"],
    ["bt2", "bt1", "路线规划算法", "FF", "2"],
  ]) {
    await row(id).locator(".childName").click();
    await button("依赖", dialog).click();
    await dialog.getByLabel("添加前置项").selectOption(source);
    await dialog.getByLabel(title + "依赖类型").selectOption(type);
    await dialog.getByLabel(title + "间隔工作日").fill(lag);
    await save(submit);
  }
  await row("bt0").locator(".childName").click();
  await button("依赖", dialog).click();
  await dialog.getByLabel("添加前置项").selectOption("at0");
  await submit();
  await impact.waitFor();
  assert.match(await impact.innerText(), /可顺延/);
  if (process.env.SHIXU_STAGE === "1")
    await page.screenshot({ path: "work/relImpact.png" });
  await impact.getByRole("radio", { name: /仅保存原修改/ }).check();
  assert.match(await impact.innerText(), /预览 · 不会写入/);
  await button("保留风险并保存", impact).waitFor();
  await impact.getByRole("radio", { name: /一起顺延/ }).check();
  assert.equal(await impact.locator(".impactStep").count(), 3);
  assert.match(await impact.innerText(), /路线规划算法.*2027-01-20/);
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 760 });
    assert.ok(
      await impact.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    );
    if (process.env.SHIXU_STAGE === "1")
      await page.screenshot({ path: "work/impact" + width + ".png" });
  }
  const moved = await save(() => button("保存并顺延 3 项", impact).click());
  assert.equal(moved.features[1].tasks[2].start, "2027-01-19");
  await page.setViewportSize({ width: 1440, height: 920 });
  assert.equal(moved.features[1].tasks[0].start, "2027-01-08");
  const undone = await save(() => page.keyboard.press("Control+z"));
  assert.equal(undone.features[1].tasks[0].start, "2027-01-05");
  assert.equal(undone.features[1].tasks[0].predecessors, undefined);
  await row("at2").locator(".childName").click();
  await button("依赖", dialog).click();
  await dialog.getByLabel("添加前置项").selectOption("at1");
  await dialog.getByLabel("登录与鉴权依赖类型").selectOption("FF");
  await dialog.getByLabel("登录与鉴权间隔工作日").fill("4");
  await save(submit);
  await button("排期决策").click();
  await page.getByLabel("试排成员").selectOption("p2");
  await button("开始试排").click();
  await dialog
    .getByRole("checkbox", { name: "登录与鉴权", exact: true })
    .check();
  assert.match(await dialog.innerText(), /未参与调整/);
  await dialog.getByRole("checkbox", { name: /同时顺延/ }).check();
  assert.match(await dialog.locator(".impactList").innerText(), /个人中心开发/);
  await button("核对变更 · 2 项", dialog).click();
  await dialog.getByLabel("发布原因").fill("回归测试联动调整");
  const publishing = page.waitForResponse(
    (r) => r.request().postDataJSON()?.op === "publish",
  );
  await button("确认发布 · 2 项", dialog).click();
  assert.ok((await publishing).ok());
  await dialog.waitFor({ state: "hidden" });
  await save(() => button("撤销上次修改").click());
  await summary("d");
  await button("按树多选", dialog).click();
  await dialog.getByLabel("搜索前置项").fill("账号体系");
  await dialog.getByRole("checkbox", { name: /账号体系设计/ }).check();
  await button("完成选择", dialog).click();
  await dialog.getByLabel("账号体系设计依赖类型").selectOption("SS");
  await dialog.getByLabel("添加前置项").selectOption("e");
  await dialog.getByLabel("设备管理依赖类型").selectOption("FF");
  await dialog.getByLabel("设备管理间隔工作日").fill("1");
  const initial = await read();
  await submit();
  await impact.waitFor();
  assert.match(await impact.innerText(), /需处理/);
  await button("返回调整", impact).click();
  assert.equal((await read()).revision, initial.revision);
  accept = true;
  const changed = await save(async () => {
    await submit();
    await button("保留风险并保存", impact).click();
  });
  assert.deepEqual(
    changed.features
      .find((f) => f.id === "d")
      .predecessors.map((e) => [e.id, e.type, e.lag]),
    [
      ["at0", "SS", 0],
      ["e", "FF", 1],
    ],
  );
  await row("at0").locator(".childName").click();
  await button("依赖", dialog).click();
  for (const id of ["d", "dt0", "a"])
    assert.ok(
      await dialog
        .locator('option[value="' + id + '"]')
        .last()
        .evaluate((x) => x.disabled),
      id,
    );
  await close();
  await row("dt0").locator(".childName").click();
  await button("依赖", dialog).click();
  assert.match(
    await dialog.locator(".relInherited").first().innerText(),
    /继承自上级.*|车辆控制/,
  );
  const draftName = dialog.locator('input[maxlength="80"]').first();
  await draftName.fill("保留在此处的草稿");
  const inheritedLink = page
    .locator(".relInherited")
    .getByRole("button", { name: /在「车辆控制」修改.*设备管理/ });
  await inheritedLink.scrollIntoViewIfNeeded();
  const details = page
    .locator("dialog[open]")
    .filter({ has: page.locator(".featurePeek") });
  const deviceLink = dialog.getByRole("button", {
    name: /查看特性 · 车联服务平台 .*设备管理$/,
  });
  const beforeReading = await read();
  const originUrl = page.url();
  const y = (await deviceLink.boundingBox()).y;
  await deviceLink.focus();
  await page.keyboard.press("Enter");
  await details.waitFor();
  for (const expected of [
    "车联服务平台",
    "设备管理",
    "设备注册服务",
    "在线状态同步",
    "周宁",
    "张明",
    "2027-01-11",
    "2027-01-22",
    "车辆控制",
  ])
    assert.ok((await details.innerText()).includes(expected), expected);
  await details
    .getByRole("button", { name: /查看特性 · .*设备注册服务$/ })
    .click();
  assert.match(await details.innerText(), /0\.5/);
  await button("返回原位置", details).click();
  assert.equal(page.url(), originUrl);
  assert.ok(await deviceLink.evaluate((el) => document.activeElement === el));
  assert.ok(Math.abs((await deviceLink.boundingBox()).y - y) < 4);
  assert.equal(await draftName.inputValue(), "保留在此处的草稿");
  assert.equal((await read()).revision, beforeReading.revision);
  const pos = (await inheritedLink.boundingBox()).y;
  const related = page
    .locator("dialog[open]")
    .filter({ has: page.locator(".relatedEditor") });
  await inheritedLink.click();
  assert.match(await related.innerText(), /影响.*3.*执行项/);
  const lag = related.getByLabel("设备管理间隔工作日");
  assert.equal(await lag.inputValue(), "1");
  await button("返回", related).click();
  assert.equal(await draftName.inputValue(), "保留在此处的草稿");
  assert.ok(Math.abs((await inheritedLink.boundingBox()).y - pos) < 4);
  await inheritedLink.click();
  await lag.fill("0");
  await related.getByRole("button", { name: /查看特性 · .*设备管理$/ }).click();
  await details.waitFor();
  await page.keyboard.press("Escape");
  await details.waitFor({ state: "hidden" });
  assert.equal(await lag.inputValue(), "0");
  const done = page.waitForResponse(
    (r) => r.request().postDataJSON()?.op === "save",
  );
  await button("保存并返回", related).click();
  assert.ok((await done).ok());
  await related.waitFor({ state: "hidden" });
  assert.equal(await draftName.inputValue(), "保留在此处的草稿");
  const actual = (await read()).data.projects[0].features.find(
    (f) => f.id === "d",
  );
  assert.equal(actual.tasks[0].name, "车控接口定义");
  assert.equal(actual.predecessors.find((e) => e.id === "e").lag, 0);
  assert.match(
    await dialog.locator(".relInherited").first().innerText(),
    /完成后完成.*无额外间隔/,
  );
  await close();
  await row("dt0").locator(".leafAdd").click();
  await dialog.getByLabel("子项名称").fill("承接接口工作");
  const added = await save(() => button("确认添加", dialog).click());
  const f = added.features.find((f) => f.id === "dt0");
  assert.equal(f.owner, undefined);
  assert.equal(f.tasks.length, 1);
  await summary("dt0");
  assert.match(await dialog.locator(".summaryOwners").innerText(), /周宁/);
  assert.equal(
    await dialog.getByRole("combobox", { name: "负责人", exact: true }).count(),
    0,
  );
  await close();
  await row(f.tasks[0].id).locator(".childName").click();
  await dialog
    .getByRole("combobox", { name: "负责人", exact: true })
    .selectOption("p3");
  await save(submit);
  await summary("dt0");
  assert.match(await dialog.locator(".summaryOwners").innerText(), /许然/);
  await close();
  await button("时间轴").click();
  await button("全局").click();
  await page
    .locator('[data-rel-row="' + f.tasks[0].id + '"] .childName')
    .hover();
  await page
    .locator(".dependencyLines path")
    .first()
    .waitFor({ state: "attached" });
  await page.mouse.move(0, 0);
  await page
    .locator(".dependencyLines path")
    .first()
    .waitFor({ state: "detached" });
  await button("排期决策").click();
  await button("查看交付风险").click();
  await dialog
    .locator(".riskLinks")
    .getByRole("button", { name: /在「车辆控制」修改.*设备管理/ })
    .first()
    .click();
  await related.waitFor();
  assert.equal(await related.locator(".relFocused select").inputValue(), "FF");
  await related.getByLabel("设备管理依赖类型").selectOption("SF");
  await button("保存并返回", related).click();
  await impact.waitFor();
  assert.match(await impact.innerText(), /未排期/);
  await button("保留风险并保存", impact).click();
  await related.waitFor({ state: "hidden" });
  await button("重新预演", dialog).click();
  await dialog
    .getByText(/开始后完成（SF）/)
    .first()
    .waitFor();
  await close();
  for (const width of [320, 390]) {
    const mobile = await browser.newPage({
      viewport: { width, height: 810 },
      hasTouch: true,
      isMobile: true,
    });
    mobile.setDefaultTimeout(4000);
    mobile.on("pageerror", (e) => errors.push(e.message));
    await signIn(mobile, server);
    await mobile.goto(url);
    await button("特性树", mobile).tap();
    await mobile
      .locator('[data-tree-id="' + f.tasks[0].id + '"] .childName')
      .tap();
    await button("依赖", mobile).tap();
    const link = mobile.getByRole("button", {
      name: /在「车辆控制」修改.*设备管理/,
    });
    await link.scrollIntoViewIfNeeded();
    assert.match(await link.locator("..").innerText(), /首次投入 2027-01-11/);
    const peek = mobile
      .locator("dialog[open]")
      .filter({ has: mobile.locator(".featurePeek") });
    await mobile.getByRole("button", { name: /查看特性 · .*设备管理$/ }).tap();
    await peek.waitFor();
    await mobile.waitForTimeout(250);
    if (process.env.SHIXU_STAGE === "1")
      await mobile.screenshot({ path: "work/peek" + width + ".png" });
    assert.ok(
      await peek.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    );
    await button("返回原位置", peek).tap();
    await mobile.waitForTimeout(250);
    if (process.env.SHIXU_STAGE === "1")
      await mobile.screenshot({ path: "work/inherited" + width + ".png" });
    await link.tap();
    const nested = mobile
      .locator("dialog[open]")
      .filter({ has: mobile.locator(".relatedEditor") });
    await nested.waitFor();
    await mobile.waitForTimeout(250);
    assert.ok(
      await nested.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    );
    if (process.env.SHIXU_STAGE === "1")
      await mobile.screenshot({ path: "work/linked" + width + ".png" });
    await button("返回", nested).tap();
    await mobile.locator("dialog[open] header button").tap();
    await mobile.locator('[data-tree-id="d"] .more').tap();
    await mobile.locator(".summaryDependencies summary").first().tap();
    const fit = async () =>
      assert.deepEqual(
        await mobile
          .locator("dialog,.dependencyFields,.relEdge,.relParams,.relPicker")
          .evaluateAll((els) =>
            els
              .filter((e) => e.scrollWidth > e.clientWidth + 1)
              .map((e) => [e.className, e.scrollWidth, e.clientWidth]),
          ),
        [],
      );
    await mobile.locator(".relEdge").first().scrollIntoViewIfNeeded();
    await fit();
    if (process.env.SHIXU_STAGE === "1")
      await mobile.screenshot({ path: "work/rel" + width + ".png" });
    await button("按树多选", mobile).tap();
    await mobile.getByLabel("筛选依赖项目").selectOption("beta");
    await mobile.locator(".relTree").scrollIntoViewIfNeeded();
    await fit();
    if (process.env.SHIXU_STAGE === "1")
      await mobile.screenshot({ path: "work/pick" + width + ".png" });
    await mobile.close();
  }
  assert.deepEqual(errors, []);
  console.log(
    "summary & leaf, cross-project edges, inheritance, confirmation, cycle, phone OK",
  );
} finally {
  await browser?.close();
  server.closeAllConnections();
  server.close();
  db.close();
}
