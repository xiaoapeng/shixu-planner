import assert from "node:assert/strict";
import { once } from "node:events";
import { connect } from "../../portable/sqlite.mjs";
import { makeServer } from "../../portable/server.mjs";
import { schedule } from "../../src/domain/plan.ts";
import { sample } from "../../src/domain/sample.ts";
import { signIn } from "../session-client.mjs";

const { chromium } = await import(
  process.env.PLAYWRIGHT_MODULE || "playwright"
);
const db = connect(":memory:");
assert.equal((await db.one("PRAGMA database_list")).file, "");
const server = makeServer(db);
const now = new Date("2026-12-27T23:59:50+08:00"),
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
  project.marks = [
    { id: "sat", date: "2027-01-09", name: "验收", color: 1 },
    { id: "sun", date: "2027-01-31", name: "发布", color: 2 },
  ];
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
  const before = await call("read");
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
  const capture = async (name) => {
    if (process.env.STUDIO_CAPTURE) {
      await page.waitForTimeout(230);
      await page.screenshot({ path: "work/studio-" + name + ".png" });
    }
  };
  await capture("start");
  const milestones = dialog.locator(".studioMarks span");
  assert.deepEqual(await milestones.allInnerTexts(), [
    "◆ 1/9 验收",
    "◆ 1/31 发布",
  ]);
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
  await capture("select");
  await button("分给周宁", dialog).click();
  // Inspecting the preview may change the visible month, never the batch start.
  const batchDate = dialog.getByLabel("批次起点");
  const month = dialog.getByLabel("排期月份");
  // The requested Saturday is before the first visible day of the preview.
  const item = row(2);
  for (const target of ["indirect", ".studioHandle", ".studioBar.ghost"]) {
    await batchDate.fill("2027-01-09");
    assert.match(
      await item.locator(".studioBar.ghost").getAttribute("title"),
      /2027-01-11 至/,
    );
    if (target === "indirect") {
      await row(6).locator(".studioName").click();
      await item.locator(".studioHandle").focus();
      assert.equal(await item.locator(".studioBar.ghost").count(), 0);
      await page.keyboard.press("ArrowRight");
    } else await item.locator(target).press("ArrowRight");
    assert.match(
      await item.locator(".studioBar:not(.ghost)").getAttribute("title"),
      /2027-01-12 至/,
    );
    await button("撤销", dialog).click();
    await item.locator(".studioName").click();
  }
  await batchDate.fill("2027-01-29");
  const previewRange = await dialog.locator(".studioSummary small").innerText();
  await row(2).locator(".studioBar.ghost").click();
  assert.equal(await batchDate.inputValue(), "2027-01-29");
  await row(4).locator(".studioOutside").tap();
  assert.equal(await month.inputValue(), "2027-02");
  assert.equal(await batchDate.inputValue(), "2027-01-29");
  await row(4).locator(".studioBar.ghost").press("Enter");
  await button("上月", dialog).click();
  await row(2).locator(".studioName").click();
  assert.equal(
    await dialog.locator(".studioSummary small").innerText(),
    previewRange,
  );
  await button("管理批次", dialog).click();
  await button("关闭操作面板", dialog).click();
  assert.equal(await batchDate.inputValue(), "2027-01-29");
  for (const owner of ["周宁", "林晓", "周宁"]) {
    await row(4).locator(".studioOwner").click();
    const candidate = button("分给" + owner, dialog);
    await candidate.getByText(/预计 .* 完成/).waitFor();
    const estimate = (await candidate.innerText()).match(/预计 (\S+) 完成/)[1];
    assert.match(
      await dialog.locator(".studioAssign").innerText(),
      /从 2027-01-29 起试排/,
    );
    await candidate.click();
    assert.equal(await batchDate.inputValue(), "2027-01-29");
    const range = await dialog.locator(".studioSummary small").innerText();
    assert.match(range, /台架准备/);
    assert.ok(range.endsWith(estimate), range + " 应于 " + estimate + " 完成");
  }
  await button("确认落位", dialog).click();
  await button("上月", dialog).click();
  assert.match(
    await row(2).locator(".studioBar").getAttribute("title"),
    /2027-01-29/,
  );
  await button("撤销", dialog).click();
  assert.notEqual(await batchDate.inputValue(), "2027-01-29");
  await drag(
    dialog.locator(".studioHandle").first(),
    dialog.locator('[data-studio-day="2027-01-08"]'),
  );
  await row(2).locator(".studioBar:not(.ghost)").waitFor();
  const placed = await batchDate.inputValue();
  const originalBar = await item.locator(".studioBar").getAttribute("title");
  await batchDate.fill("");
  for (const target of [".studioHandle", ".studioBar"]) {
    const control = item.locator(target);
    await control.press("ArrowRight");
    assert.equal(await batchDate.inputValue(), "");
    await drag(control, dialog.locator('[data-studio-day="2027-01-15"]'));
    assert.equal(await batchDate.inputValue(), "");
    assert.equal(
      await item.locator(".studioBar").getAttribute("title"),
      originalBar,
    );
  }
  await batchDate.fill(placed);
  await item.locator(".studioHandle").press("ArrowRight");
  assert.equal(await batchDate.inputValue(), "2027-01-11");
  await button("撤销", dialog).click();
  await drag(row(2).locator(".studioPin"), row(3).locator(".studioBar"));
  await dialog.locator("[data-studio-edge]").first().waitFor();
  await button("连依赖", dialog).click();
  await row(4).locator(".studioName").click();
  await row(3).locator(".studioName").click();
  await button("调序并连线", dialog).click();
  await button("结束连线", dialog).click();
  await button("撤销", dialog).click();
  await button("重做", dialog).click();
  await row(2).locator(".studioName").click();
  await button("按余量重排", dialog).click();
  assert.deepEqual((await call("read")).data, before.data);
  await capture("full");
  await button("预览更改", dialog).focus();
  await page.keyboard.down("Enter");
  const confirmSave = button("确认保存", dialog);
  await confirmSave.waitFor();
  assert.ok(await confirmSave.evaluate((el) => el === document.activeElement));
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  assert.ok(await confirmSave.isEnabled(), "长按回车只打开预览");
  assert.equal((await call("read")).revision, before.revision);
  await confirmSave.press("Enter");
  await dialog.waitFor({ state: "hidden" });
  const after = await call("read");
  const saved = after.data.projects[0],
    tasks = saved.features[0].tasks;
  assert.equal(after.revision, before.revision + 1);
  assert.equal(saved.studio.batches.length, 1);
  assert.equal(saved.studio.fixed[0].id, "studio7");
  assert.equal(tasks[7].days, 2);
  assert.equal(tasks[7].rate, 0.1);
  assert.equal(tasks[2].start, "2027-01-08");
  assert.equal(tasks[2].profile?.[0] ?? tasks[2].rate, 0.9);
  assert.equal(tasks[3].predecessors.length, 2);
  assert.ok(
    saved.studio.order.indexOf("studio4") <
      saved.studio.order.indexOf("studio3"),
  );
  await page.reload();
  await button("排期工具").click();
  assert.equal(
    await page
      .getByRole("dialog", { name: "排期工具" })
      .locator("section h3")
      .first()
      .innerText(),
    "排期助手",
  );
  await button(
    "沉浸排期",
    page.getByRole("dialog", { name: "排期工具" }),
  ).click();
  await dialog.locator(".studioHandle").first().waitFor();
  assert.equal(await dialog.locator("[data-studio-edge]").count(), 2);
  // Extending through a weekend changes the commitment even if there
  // are no extra working days. A changed total must not double-count it.
  for (const end of ["2027-01-31", "2027-01-28"]) {
    await dialog.locator(".studioFixed").first().click();
    await dialog.getByLabel("固定结束日期").fill(end);
    await button("应用固定投入", dialog).click();
    await button("预览更改", dialog).click();
    const preview = dialog.locator(".studioPanelBody");
    const summary = await preview.locator("p").first().innerText();
    assert.match(summary, /^1 个执行项有改动/);
    assert.match(summary, /1 项调整固定投入/);
    assert.ok((await preview.innerText()).includes(end));
    await page.keyboard.press("Escape");
    await button("撤销", dialog).click();
    assert.ok(await button("预览更改", dialog).isDisabled());
  }
  const restDays = dialog.getByLabel("休息日", { exact: true });
  await restDays.check();
  const dragAcrossDays = async (from, to, extra = 0) => {
    const center = async (n) => {
      const rect = await dialog
        .locator(
          '[data-studio-day="2027-01-' + String(n).padStart(2, "0") + '"]',
        )
        .boundingBox();
      return rect.x + rect.width / 2;
    };
    const bar = row(2).locator(".studioBar");
    const rect = await bar.boundingBox();
    const x = await center(from),
      y = rect.y + rect.height / 2;
    assert.ok(
      await bar.evaluate(
        (el, { x, y }) => el.contains(document.elementFromPoint(x, y)),
        { x, y },
      ),
    );
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move((await center(to)) + extra, y + 8, { steps: 5 });
    await page.mouse.up();
  };
  for (const [from, to, bias] of [
    [9, 9, 0],
    [10, 10, 6],
    [9, 10, 0],
    [9, 11, 0],
  ]) {
    await dragAcrossDays(from, to, bias);
    assert.ok(
      await button("预览更改", dialog).isDisabled(),
      "同一工作日内不应改期",
    );
    assert.ok(await button("撤销", dialog).isDisabled());
  }
  for (const [from, to, start] of [
    [9, 8, "2027-01-07"],
    [10, 12, "2027-01-11"],
    [8, 9, "2027-01-11"],
  ]) {
    await dragAcrossDays(from, to);
    assert.equal(await dialog.getByLabel("批次起点").inputValue(), start);
    await button("撤销", dialog).click();
  }
  await restDays.uncheck();
  await button("依赖 2", dialog).click();
  await dialog.getByRole("button", { name: "解除依赖" }).first().click();
  assert.equal(await dialog.locator("[data-studio-edge]").count(), 1);
  await button("撤销", dialog).click();
  await row(6).locator(".studioPick").click();
  await button("设为固定投入", dialog).click();
  await dialog.getByLabel("固定投入负责人").selectOption("p2");
  await dialog.getByLabel("固定开始日期").fill("2027-01-08");
  await dialog.getByLabel("固定结束日期").fill("2027-01-08");
  await dialog.getByLabel("每工作日投入（人日）").fill("0.2");
  await button("应用固定投入", dialog).click();
  await dialog.locator(".studioStatus.isError").waitFor();
  assert.match(
    await dialog.locator(".studioStatus").innerText(),
    /超出 0.2 人日/,
  );
  assert.ok((await dialog.locator(".studioRow.problem").count()) >= 2);
  await capture("conflict");
  await button("撤销", dialog).click();
  await button("折叠A批", dialog).click();
  assert.equal(await dialog.locator("[data-studio-task]").count(), 6);
  const foldedRow = dialog
    .locator(".studioRow")
    .filter({ has: button("展开A批", page) });
  const foldedName = foldedRow.locator(".studioName");
  assert.match(await foldedName.innerText(), /共 3 人日/);
  const foldedText = await foldedName.getAttribute("title");
  const batchEnd = tasks
    .slice(2, 5)
    .map((t) => schedule(t, after.data.calendar).end)
    .sort()
    .at(-1);
  assert.ok(
    foldedText.includes("A 批 · 3 项 · 共 3 人日 · 2027-01-08 至 " + batchEnd),
    foldedText,
  );
  assert.equal(
    await foldedRow.locator(".studioBar").getAttribute("aria-label"),
    foldedText,
  );
  await foldedName.click();
  await button("管理批次", dialog).click();
  await button("解散", dialog).click();
  assert.match(await row(2).locator(".studioName").innerText(), /上电自检/);
  assert.equal(await button("展开A批", dialog).count(), 0);
  await button("撤销", dialog).click();
  if (await button("折叠A批", dialog).isVisible())
    await button("折叠A批", dialog).click();
  // A batch summary is not a dependency endpoint, even when its bar is dated.
  await button("连依赖", dialog).click();
  await foldedName.press("Enter");
  await button("折叠A批", dialog).waitFor();
  assert.match(
    await dialog.locator(".studioSummary").innerText(),
    /请选择前置/,
  );
  await button("折叠A批", dialog).click();
  await row(0).locator(".studioName").click();
  await foldedRow.locator(".studioBar").tap();
  await button("折叠A批", dialog).waitFor();
  assert.match(
    await dialog.locator(".studioSummary").innerText(),
    /已选前置.*信号定义/,
  );
  assert.ok(await button("依赖 2", dialog).isVisible());
  // Esc cancels a held press even before the pointer has moved.
  const successor = row(4).locator(".studioName");
  await successor.hover();
  await page.mouse.down();
  await page.keyboard.press("Escape");
  await page.mouse.up();
  assert.ok(await button("依赖 2", dialog).isVisible());
  assert.match(
    await dialog.locator(".studioSummary").innerText(),
    /已选前置.*信号定义/,
  );
  await successor.click();
  assert.ok(await button("依赖 3", dialog).isVisible());
  await button("结束连线", dialog).click();
  await button("撤销", dialog).click();
  await button("折叠A批", dialog).click();
  await drag(
    dialog.locator(".studioHandle").first(),
    dialog.locator('[data-studio-day="2027-01-15"]'),
  );
  assert.equal(await dialog.getByLabel("批次起点").inputValue(), "2027-01-15");
  await button("展开A批", dialog).click();
  await row(4).locator(".studioName").click();
  await button("管理批次", dialog).click();
  await button("仅移出这项", dialog).click();
  // 2, 4, 3 were grouped. Taking out 4 leaves two independent items.
  assert.equal(await dialog.locator(".studioGroup").count(), 0);
  for (const id of [2, 4, 3])
    assert.ok(await row(id).locator(".studioSolo").isVisible());
  await button("撤销", dialog).click();
  await button("撤销", dialog).click();
  await row(0).locator(".studioPick").click();
  await row(1)
    .locator(".studioPick")
    .click({ modifiers: ["Shift"] });
  await row(6)
    .locator(".studioPick")
    .click({ modifiers: [process.platform === "darwin" ? "Meta" : "Control"] });
  assert.equal(
    await dialog.locator(".studioPick[aria-pressed=true]").count(),
    3,
  );
  await button("分给周宁", dialog).click();
  assert.equal(await dialog.locator(".studioGroup").count(), 2);
  assert.equal(await row(6).locator(".studioGroup").count(), 0);
  await button("撤销", dialog).click();
  await button("选特性", dialog).click();
  await dialog.locator(".studioFeature").first().click();
  await button("选择未指派项", dialog).click();
  assert.equal(
    await dialog.locator(".studioPick[aria-pressed=true]").count(),
    4,
  );
  await page.keyboard.press("Escape");
  await row(0).locator(".studioRank").press("ArrowDown");
  await button("退出沉浸排期", dialog).click();
  await button("保留并退出", dialog).click();
  await button("沉浸排期").click();
  assert.equal(
    await dialog
      .locator("[data-studio-task]")
      .first()
      .getAttribute("data-studio-task"),
    "studio1",
  );
  await button("预览更改", dialog).click();
  // A collaborator adds a new batch while the current tab is reviewing its own draft.
  const concurrent = structuredClone(after.data),
    p = concurrent.projects[0];
  p.features[0].tasks.push({
    id: "newTask",
    name: "异地新增",
    owner: "p2",
    start: "",
    rate: 1,
    days: 1,
  });
  p.studio.order.push("newTask");
  p.studio.batches.push(["newTask"]);
  await call("save", {
    data: concurrent,
    revision: after.revision,
    action: "异地修改",
    planning: true,
    resources: true,
    featureTree: true,
    dualDelivery: true,
    dependencyTree: true,
    phaseDependencies: true,
    phaseDeadlines: true,
    studio: true,
  });
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await button("核对新版本", dialog).waitFor();
  if (await button("关闭操作面板", dialog).isVisible())
    await button("关闭操作面板", dialog).click();
  await button("核对新版本", dialog).click();
  assert.ok(
    await button("重算并核对", dialog).evaluate(
      (el) => el === document.activeElement,
    ),
    "版本核对默认不放弃草稿",
  );
  await page.keyboard.press("Enter");
  assert.equal(await dialog.locator("[data-studio-task]").count(), 9);
  assert.equal(
    await dialog
      .locator("[data-studio-task]")
      .first()
      .getAttribute("data-studio-task"),
    "studio1",
  );
  await button("退出沉浸排期", dialog).click();
  await button("放弃草稿", dialog).click();
  assert.deepEqual((await call("read")).data, concurrent);
  // Lose a write confirmation. Subsequent edits must survive the delayed receipt.
  await button("沉浸排期").click();
  await button("连依赖", dialog).click();
  await row(0).locator(".studioName").click();
  await row(1).locator(".studioName").click();
  await button("结束连线", dialog).click();
  await button("预览更改", dialog).click();
  let late;
  await page.route("**/api/plan", async (route) => {
    const body = route.request().postDataJSON();
    if (body.op === "save") late = body;
    return route.abort();
  });
  await button("确认保存", dialog).click();
  await button("保留风险并保存").click();
  await dialog.locator(".studioPanel .studioWarn[role=alert]").waitFor();
  await button("关闭操作面板", dialog).click();
  await row(5).locator(".studioRank").press("ArrowDown");
  const external = dialog.locator('[data-studio-task="newTask"] .studioName');
  await external.click();
  await batchDate.fill("2027-01-29");
  await call("save", late);
  // The server accepted the request yesterday, but this offline tab has
  // not seen the new revision. Midnight alone is not a receipt.
  now.setTime(now.getTime() + 20_000);
  await page.clock.setFixedTime(now);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await button("核对新版本", dialog).click();
  await button("重算并核对", dialog).click();
  await dialog
    .getByText(/暂时无法核对/)
    .first()
    .waitFor();
  assert.equal(await dialog.locator("[data-save-pending=true]").count(), 1);
  await page.unroute("**/api/plan");
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await dialog.getByText(/上次提交已保存，请核对后续修改/).waitFor();
  assert.equal(await dialog.getByText(/暂时无法核对/).count(), 0);
  await button("撤销", dialog).click();
  assert.ok(await button("撤销", dialog).isDisabled(), "不能撤销已写入的连线");
  assert.equal(await dialog.locator("[data-studio-edge]").count(), 3);
  await button("重做", dialog).click();
  assert.ok(await button("撤销", dialog).isEnabled(), "后续调序仍可撤销");
  assert.ok(await button("重做", dialog).isDisabled());
  await button("核对新版本", dialog).click();
  // A receipt confirms one historical version only. While the panel is open,
  // another client removes the link that the recovered write had added.
  const receiptVersion = (await call("read")).revision;
  await call("save", {
    data: concurrent,
    revision: receiptVersion,
    action: "另一端移除连线",
    planning: true,
    resources: true,
    featureTree: true,
    dualDelivery: true,
    dependencyTree: true,
    phaseDependencies: true,
    phaseDeadlines: true,
    studio: true,
  });
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await dialog
    .locator(".studioPanelBody")
    .getByText(
      `上次提交已写入 V${receiptVersion}，当前为 V${receiptVersion + 1}。`,
      { exact: false },
    )
    .waitFor();
  await button("重算并核对", dialog).click();
  assert.equal(
    await dialog
      .locator("[data-studio-task]")
      .nth(5)
      .getAttribute("data-studio-task"),
    "studio6",
  );
  assert.equal(await dialog.locator("[data-studio-edge]").count(), 2);
  assert.equal((await call("read")).revision, receiptVersion + 1);
  // A successful rebase must not implicitly select the first task. Check
  // the target before clicking anywhere else can mask a selection change.
  assert.match(await dialog.locator(".studioSummary").innerText(), /异地新增/);
  assert.equal(await batchDate.inputValue(), "2027-01-29");
  await button("退出沉浸排期", dialog).click();
  await button("放弃草稿", dialog).click();
  await page.setViewportSize({ width: 390, height: 780 });
  await button("排期工具").tap();
  await button(
    "沉浸排期",
    page.getByRole("dialog", { name: "排期工具" }),
  ).tap();
  await row(0).locator(".studioPick").tap();
  await dialog.getByLabel("搜索负责人").fill("周宁");
  await button("分给周宁", dialog).tap();
  await dialog.getByLabel("批次起点").fill("");
  await row(0).locator(".studioName").tap();
  await button("下月", dialog).tap();
  await button("上月", dialog).tap();
  await row(0).locator(".studioOwner").tap();
  await button("分给周宁", dialog).getByText("可先分人").waitFor();
  await button("分给周宁", dialog).tap();
  assert.equal(await dialog.getByLabel("批次起点").inputValue(), "");
  assert.ok(await button("确认落位", dialog).isDisabled());
  await dialog.getByLabel("批次起点").fill("2027-01-05");
  await button("确认落位", dialog).tap();
  await row(0).locator(".studioBar:not(.ghost)").waitFor();
  assert.ok(
    await dialog
      .locator(".studioShell")
      .evaluate((el) => el.scrollWidth === el.clientWidth),
  );
  async function checkStudioStatus(expected) {
    const title = dialog.locator(".studioTitle small");
    assert.ok(await title.isVisible(), "排期状态应始终可见");
    assert.ok((await title.innerText()).includes(expected));
    assert.ok(
      await title.evaluate((el) => {
        const top = el.closest(".studioTop");
        const status = el.getBoundingClientRect(),
          first = top.querySelector("button").getBoundingClientRect();
        const bounds = top.getBoundingClientRect();
        return (
          el.scrollWidth <= el.clientWidth + 1 &&
          top.scrollWidth <= top.clientWidth + 1 &&
          status.right <= first.left &&
          status.top >= bounds.top &&
          status.bottom <= bounds.bottom
        );
      }),
      "排期状态应完整可读，不能遮挡工具按钮",
    );
  }
  await checkStudioStatus("已暂存");
  await capture("phone");
  for (const [width, height] of [
    [320, 568],
    [568, 320],
    [740, 360],
    [812, 375],
    [844, 390],
  ]) {
    await page.setViewportSize({ width, height });
    await checkStudioStatus("已暂存");
    const board = dialog.locator(".studioView");
    const date = dialog.getByLabel("批次起点");
    assert.ok(
      (await date.boundingBox()).width >= 130,
      "可读的完整起点日期 " + width,
    );
    assert.ok(
      await dialog
        .locator(".studioOps")
        .evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
      "操作栏不溢出 " + width,
    );
    for (const last of [false, true]) {
      await board.evaluate((el, end) => {
        el.scrollTop = end ? el.scrollHeight : 0;
      }, last);
      const rows = dialog.locator("[data-studio-task]");
      const current = last ? rows.last() : rows.first();
      const r = await current.boundingBox();
      const header = await dialog.locator(".studioHead").boundingBox();
      const balance = await dialog.locator(".studioBalance").boundingBox();
      assert.ok(
        r.y >= header.y + header.height - 1 && r.y + r.height <= balance.y + 1,
        "首尾行完整可见 " + width,
      );
      assert.ok(balance.y + balance.height <= height, "余量可见");
    }
    await capture("viewport-" + width);
  }
  await page.setViewportSize({ width: 390, height: 780 });
  await button("退出沉浸排期", dialog).tap();
  await button("放弃草稿", dialog).tap();
  await page.setViewportSize({ width: 1400, height: 860 });
  // Keep task anchors and keyboard access across long, partially rendered lists.
  const lastPlan = await call("read");
  lastPlan.data.people.find((person) => person.id === "p3").name = "未指派";
  for (const person of lastPlan.data.people)
    if (["p4", "p5"].includes(person.id)) person.name = "同名工程师";
  const bulk = lastPlan.data.projects[0];
  bulk.rootTasks = Array.from({ length: 500 }, (_, i) => ({
    id: "long" + i,
    name: "长列表" + i,
    days: 1,
    rate: 1,
    start: "",
    owner: "",
  }));
  bulk.rootTasks[0].phaseDeadline = { id: bulk.phases[1].id, advance: 0 };
  bulk.rootTasks[1].start = bulk.rootTasks[2].start = "2027-01-07";
  bulk.rootTasks[2].predecessors = [{ id: "long1", lag: 0 }];
  bulk.rootTasks[3].owner = "p3";
  bulk.rootTasks[7].owner = "p4";
  bulk.rootTasks[4].owner = "p2";
  bulk.rootTasks[6].owner = "p2";
  bulk.rootTasks[150].predecessors = [{ id: "long49", lag: 0 }];
  bulk.rootTasks[498].start = "2027-02-26";
  bulk.rootTasks[499].start = "2027-02-25";
  bulk.rootTasks[499].predecessors = [{ id: "long498", lag: 0 }];
  bulk.studio.order.push(...bulk.rootTasks.map((t) => t.id));
  const big = bulk.rootTasks.slice(50, 250);
  for (const item of big) item.owner = "p0";
  bulk.studio.batches.push(big.map((t) => t.id));
  await call("save", {
    revision: lastPlan.revision,
    data: lastPlan.data,
    action: "添加长列表样例",
    planning: true,
    resources: true,
    featureTree: true,
    dualDelivery: true,
    dependencyTree: true,
    studio: true,
    phaseDependencies: true,
    phaseDeadlines: true,
  });
  await page.reload();
  await button("沉浸排期").click();
  await dialog
    .locator('[data-studio-task="long499"]')
    .waitFor({ state: "attached" });
  assert.ok(
    (await dialog.locator(".studioName").count()) < 150,
    "只渲染视口附近的操作控件",
  );
  const targetRow = (i) => dialog.locator('[data-studio-task="long' + i + '"]');
  await targetRow(1).locator(".studioPick").click();
  await button("分给未指派 · 编号 p3", dialog).click();
  await button("预览更改", dialog).click();
  const assignment = await dialog.locator(".studioPanelBody").innerText();
  assert.match(assignment, /原 · 未指派 · 2027-01-07/);
  assert.match(assignment, /现 · 未指派 · 编号 p3 · 2027-01-07/);
  await page.keyboard.press("Escape");
  await button("撤销", dialog).click();
  await targetRow(3).locator(".studioName").click();
  await button("单项操作", dialog).click();
  await button("清除本项日期与人选，保留依赖", dialog).click();
  await button("预览更改", dialog).click();
  const removed = await dialog.locator(".studioPanelBody").innerText();
  assert.match(removed, /原 · 未指派 · 编号 p3 · 未排期/);
  assert.match(removed, /现 · 未指派 · 未排期/);
  await page.keyboard.press("Escape");
  await button("撤销", dialog).click();
  await targetRow(7).locator(".studioOwner").click();
  const searchPerson = dialog.getByLabel("搜索负责人");
  await searchPerson.fill("同名工程师");
  await searchPerson.press("Escape");
  assert.equal(await searchPerson.inputValue(), "");
  await searchPerson.fill("同名工程师");
  await button("分给同名工程师 · 编号 p5", dialog).click();
  await button("预览更改", dialog).click();
  const swapped = await dialog.locator(".studioPanelBody").innerText();
  assert.match(swapped, /原 · 同名工程师 · 编号 p4/);
  assert.match(swapped, /现 · 同名工程师 · 编号 p5/);
  await page.keyboard.press("Escape");
  await dialog.locator(".studioPanel").waitFor({ state: "hidden" });
  assert.ok(await dialog.isVisible(), "连续关闭预览仍应保留沉浸排期和草稿");
  assert.ok(await button("预览更改", dialog).isEnabled());
  for (let i = 0; i < 3; i++) {
    await button("预览更改", dialog).press("Enter");
    await button("确认保存", dialog).waitFor();
    await page.keyboard.press("Escape");
    await button("撤销", dialog).waitFor();
    assert.ok(await button("撤销", dialog).isEnabled());
  }
  for (const key of ["Escape", "Enter"]) {
    const ownerEntry = targetRow(1).locator(".studioOwner");
    await ownerEntry.press("Enter");
    await searchPerson.fill("周宁");
    const viewport = dialog.locator(".studioView");
    await viewport.evaluate((el) => {
      el.scrollTop = 750;
    });
    assert.ok(await viewport.evaluate((el) => el.scrollTop > 500));
    await searchPerson.press("Escape");
    if (key === "Escape") await page.keyboard.press(key);
    else await button("关闭操作面板", dialog).press(key);
    await searchPerson.waitFor({ state: "hidden" });
    assert.ok(await ownerEntry.evaluate((el) => el === document.activeElement));
    const entry = await ownerEntry.boundingBox();
    const header = await viewport.locator(".studioHead").boundingBox();
    assert.ok(
      entry.y >= header.y + header.height,
      "关闭选人后入口不被固定表头遮挡",
    );
  }
  // Search is inside a non-modal panel. When its input disappears Esc must
  // still protect the draft, including when no button has keyboard focus.
  const pickFirst = targetRow(1).locator(".studioPick");
  // The latest multi-select entry can differ from the first chosen task
  // and from the row under the keyboard cursor. Keep it through scrolling.
  const pickEntry = targetRow(310).locator(".studioPick");
  for (const via of ["Escape", "button"]) {
    await pickFirst.click();
    await targetRow(310).scrollIntoViewIfNeeded();
    await pickEntry.click({ modifiers: ["ControlOrMeta"] });
    assert.match(
      await dialog.locator(".studioSummary").innerText(),
      /选中 2 项/,
    );
    await pickEntry.press("ArrowDown");
    await page.keyboard.press("ArrowDown");
    assert.ok(
      await targetRow(312).evaluate((el) =>
        el.contains(document.activeElement),
      ),
    );
    await searchPerson.focus();
    await dialog.locator(".studioView").evaluate((el) => (el.scrollTop = 0));
    // Wait for the virtual window to release nearby controls.
    await targetRow(307).locator(".studioPick").waitFor({ state: "detached" });
    if (via === "Escape") await page.keyboard.press(via);
    else await button("关闭操作面板", dialog).click();
    await searchPerson.waitFor({ state: "hidden" });
    assert.ok(
      await targetRow(310).evaluate((row) => {
        const pick = row.querySelector(".studioPick");
        if (!pick || document.activeElement !== pick) return false;
        const r = pick.getBoundingClientRect();
        return pick.contains(
          document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2),
        );
      }),
      via + " 关闭面板后，最后划选的入口应持有焦点且可见",
    );
  }
  for (let i = 0; i < 3; i++) {
    await pickFirst.click();
    await searchPerson.fill("周宁");
    if (i === 0) {
      // Holding Esc should only cancel the additional drag selection,
      // even if the search field takes keyboard focus during the drag.
      await targetRow(3).locator(".studioPick").scrollIntoViewIfNeeded();
      const point = async (id) => {
        const r = await targetRow(id).locator(".studioPick").boundingBox();
        return [r.x + r.width / 2, r.y + r.height / 2];
      };
      await page.keyboard.down("ControlOrMeta");
      await page.mouse.move(...(await point(2)));
      await page.mouse.down();
      await page.mouse.move(...(await point(3)), { steps: 4 });
      await page.keyboard.up("ControlOrMeta");
      await targetRow(3).locator('.studioPick[aria-pressed="true"]').waitFor();
      await searchPerson.focus();
      await page.keyboard.down("Escape");
      await page.keyboard.down("Escape");
      await page.keyboard.up("Escape");
      await page.mouse.up();
      assert.equal(await searchPerson.inputValue(), "周宁");
      assert.equal(await pickFirst.getAttribute("aria-pressed"), "true");
      assert.equal(
        await dialog.locator('.studioPick[aria-pressed="true"]').count(),
        1,
      );
    }
    await searchPerson.press("Escape");
    assert.equal(await searchPerson.inputValue(), "");
    await page.keyboard.press("Escape");
    await searchPerson.waitFor({ state: "hidden" });
    assert.ok(await pickFirst.evaluate((el) => el === document.activeElement));
    if (i === 2) await pickFirst.blur();
    await page.keyboard.press("Escape");
    await button("保留并退出", dialog).waitFor();
    assert.ok(
      await button("继续编辑", dialog).evaluate(
        (el) => el === document.activeElement,
      ),
      "退出确认默认保留试排草稿",
    );
    await page.keyboard.press(i === 1 ? "Enter" : "Escape");
    await button("撤销", dialog).waitFor();
    assert.ok(await button("撤销", dialog).isEnabled());
  }
  await button("撤销", dialog).click();
  // Fixed dates are independent of the pending start. A redo must also
  // capture edits made since undo, including an explicitly cleared field.
  const pendingName = targetRow(4).locator(".studioName");
  await pendingName.click();
  await batchDate.fill("2027-02-16");
  await button("单项操作", dialog).click();
  await button("将本项设为固定投入", dialog).click();
  await dialog.getByLabel("固定开始日期").fill("2027-01-29");
  await dialog.getByLabel("固定结束日期").fill("2027-02-03");
  await button("应用固定投入", dialog).click();
  await button("撤销", dialog).click();
  await pendingName.click();
  assert.equal(await batchDate.inputValue(), "2027-02-16");
  await batchDate.fill("");
  await button("重做", dialog).click();
  await button("退出沉浸排期", dialog).click();
  await button("保留并退出", dialog).click();
  await dialog.waitFor({ state: "hidden" });
  await button("沉浸排期").click();
  await button("撤销", dialog).click();
  await pendingName.click();
  assert.equal(await batchDate.inputValue(), "");
  assert.ok(await button("确认落位", dialog).isDisabled());
  // Expanding an undated selection must not silently replace the date
  // supplied by the user. A cleared date must also stay cleared.
  for (const requested of ["2027-01-29", ""]) {
    await targetRow(4).locator(".studioName").click();
    await batchDate.fill(requested);
    await targetRow(4).locator(".studioPick").click();
    await targetRow(5)
      .locator(".studioPick")
      .click({ modifiers: ["Shift"] });
    const owner = button("分给林晓", dialog);
    await owner.getByText(requested ? /预计 .* 完成/ : "可先分人").waitFor();
    assert.match(
      await dialog.locator(".studioAssign").innerText(),
      requested ? /2027-01-29/ : /起点未填写/,
    );
    await owner.click();
    assert.equal(await batchDate.inputValue(), requested);
    assert.equal(await button("确认落位", dialog).isDisabled(), !requested);
    await button("撤销", dialog).click();
  }
  // A manually cleared or filled start on the later batch must survive
  // confirming an earlier batch first, without applying any other dates.
  for (const requested of ["2027-01-29", ""]) {
    await targetRow(4).locator(".studioName").click();
    if (requested)
      assert.equal(
        await batchDate.inputValue(),
        "",
        "撤销分人应恢复已清空的独立项起点",
      );
    await batchDate.fill("2027-01-13");
    await targetRow(6).locator(".studioName").click();
    await batchDate.fill(requested);
    await targetRow(requested ? 6 : 4)
      .locator(".studioPick")
      .click();
    await targetRow(requested ? 4 : 6)
      .locator(".studioPick")
      .click({
        modifiers: [process.platform === "darwin" ? "Meta" : "Control"],
      });
    assert.match(
      await dialog.locator(".studioAssignSummary").innerText(),
      /2 项/,
    );
    const person = button("分给林晓", dialog);
    await person.getByText(requested ? /预计 .* 完成/ : "可先分人").waitFor();
    if (!requested) {
      assert.match(
        await dialog.locator(".studioAssign p").first().innerText(),
        /起点未填写/,
      );
      assert.doesNotMatch(await person.innerText(), /余 |超出 /);
    }
    await person.click();
    await targetRow(4).locator(".studioName").click();
    assert.equal(await batchDate.inputValue(), "2027-01-13");
    // Even when a cleared start prevented an estimate, this other batch
    // must remember a new value entered after assignment.
    if (!requested) {
      await batchDate.fill("2027-01-22");
      await targetRow(6).locator(".studioName").click();
      assert.equal(await batchDate.inputValue(), "");
      await targetRow(4).locator(".studioName").click();
      assert.equal(await batchDate.inputValue(), "2027-01-22");
    }
    await button("确认落位", dialog).click();
    if (requested) {
      await targetRow(8).locator(".studioPick").click();
      await button("分给周宁", dialog).click();
    } else {
      await targetRow(8).locator(".studioRank").press("ArrowDown");
    }
    await targetRow(6).locator(".studioName").click();
    assert.equal(await batchDate.inputValue(), requested);
    assert.equal(await button("确认落位", dialog).isDisabled(), !requested);
    for (let i = 0; i < 3; i++) await button("撤销", dialog).click();
  }
  // Undo and redo only the unrelated reorder, retaining later edits.
  await targetRow(4).locator(".studioPick").click();
  await button("分给林晓", dialog).click();
  await targetRow(8).locator(".studioRank").press("ArrowDown");
  for (const [op, value] of [
    ["撤销", "2027-01-29"],
    ["重做", ""],
  ]) {
    await targetRow(4).locator(".studioName").click();
    await batchDate.fill(value);
    await button(op, dialog).click();
    await targetRow(4).locator(".studioName").click();
    assert.equal(await batchDate.inputValue(), value);
  }
  await button("撤销", dialog).click();
  await button("撤销", dialog).click();
  // Joining batches must use one agreed date. A deliberately empty date
  // is distinct from an untouched suggestion.
  for (const i of [4, 5]) {
    await targetRow(i).locator(".studioPick").click();
    await button("分给林晓", dialog).click();
    await batchDate.fill(i === 4 ? "2027-01-29" : "");
  }
  await button("单项操作", dialog).click();
  const merge = dialog
    .locator(".studioPanel")
    .getByRole("button", { name: /和上方任务合并/ });
  assert.ok(await merge.isDisabled());
  assert.match(await dialog.innerText(), /2027-01-29.*未填日期.*起点不同/);
  await page.keyboard.press("Escape");
  await batchDate.fill("2027-01-29");
  await button("单项操作", dialog).click();
  await merge.click();
  assert.equal(await batchDate.inputValue(), "2027-01-29");
  for (let i = 0; i < 3; i++) await button("撤销", dialog).click();
  const deadline = targetRow(0).locator(".studioDeadline");
  const deadlineTitle = "阶段截止 2027-01-17";
  assert.equal(await deadline.getAttribute("title"), deadlineTitle);
  assert.match(await deadline.innerText(), /1\/17/);
  assert.ok(
    (await targetRow(0).locator(".studioName").getAttribute("title")).includes(
      deadlineTitle,
    ),
  );
  const nextWorkday = dialog.locator('[data-studio-day="2027-01-18"]');
  assert.ok(
    Math.abs(
      (await deadline.boundingBox()).x - (await nextWorkday.boundingBox()).x,
    ) <= 2,
  );
  await restDays.check();
  assert.equal(await deadline.getAttribute("title"), deadlineTitle);
  assert.equal(await deadline.innerText(), "");
  await restDays.uncheck();
  const related = dialog.getByLabel("只看相关连线");
  const conflict = dialog
    .locator("[data-studio-edge].danger")
    .filter({ hasText: "长列表1 → 长列表2" });
  const riskCount = dialog.getByRole("button", { name: /项需核对/ });
  const allRisks = await riskCount.innerText();
  assert.equal(await conflict.count(), 1);
  await targetRow(0).locator(".studioName").click();
  await related.check();
  assert.equal(await conflict.count(), 0);
  assert.equal(await riskCount.innerText(), allRisks);
  await targetRow(2).locator(".studioName").click();
  assert.equal(await conflict.count(), 1);
  await related.uncheck();
  await targetRow(497).scrollIntoViewIfNeeded();
  await targetRow(497).locator(".studioPick").click();
  await targetRow(498)
    .locator(".studioPick")
    .click({ modifiers: ["Shift"] });
  await button("分给周宁", dialog)
    .getByText(/待排项预计 .* 完成/)
    .waitFor();
  assert.match(
    await dialog.locator(".studioAssign").innerText(),
    /1 项优先保留原排期，按余量改派会调整日期/,
  );
  await page.keyboard.press("Escape");
  await dialog.locator(".studioAssign").waitFor({ state: "hidden" });
  await targetRow(150).scrollIntoViewIfNeeded();
  const toggle = targetRow(50).locator(".studioBlock button").last();
  await toggle.waitFor();
  await toggle.evaluate((el) => el.scrollIntoView({ block: "center" }));
  const initialY = (await toggle.boundingBox()).y;
  for (const count of [310, 509]) {
    await toggle.click();
    assert.equal(await dialog.locator("[data-studio-task]").count(), count);
    assert.ok(
      Math.abs((await toggle.boundingBox()).y - initialY) < 3,
      "折叠和展开时保留批次操作位置",
    );
  }
  // Scrolling a pressed button out of the virtual window before any
  // pointer movement must not lock the following drag.
  await targetRow(312).evaluate((el) => el.scrollIntoView({ block: "center" }));
  const pressedRank = targetRow(312).locator(".studioRank");
  await pressedRank.hover();
  await page.mouse.down();
  await targetRow(310).locator(".studioRank").focus();
  await page.mouse.wheel(0, (await targetRow(312).boundingBox()).height * 100);
  await pressedRank.waitFor({ state: "detached" });
  await page.mouse.up();
  // Hold the pointer still while the wheel moves two more rows underneath it.
  for (const pick of [true, false]) {
    await targetRow(312).evaluate((el) =>
      el.scrollIntoView({ block: "center" }),
    );
    const point = async (id) => {
      const r = await targetRow(id)
        .locator(pick ? ".studioPick" : ".studioRank")
        .boundingBox();
      return [r.x + r.width / 2, r.y + r.height / 2];
    };
    const from = await point(310),
      to = await point(312);
    const preview = (id) =>
      dialog.locator(
        `[data-studio-task="long${id}"]` +
          (pick ? ' .studioPick[aria-pressed="true"]' : ".after"),
      );
    await page.mouse.move(...from);
    await page.mouse.down();
    await page.mouse.move(...to, { steps: 5 });
    await preview(312).waitFor();
    await page.mouse.wheel(0, to[1] - from[1]);
    await page.waitForFunction(
      ([x, y]) =>
        document.elementFromPoint(x, y)?.closest("[data-studio-task]")?.dataset
          .studioTask === "long314",
      to,
    );
    await preview(314).waitFor();
    const selected = () =>
      dialog
        .locator('.studioRow:has(.studioPick[aria-pressed="true"])')
        .evaluateAll((rows) => rows.map((r) => r.dataset.studioTask));
    const range = pick && (await selected());
    await page.mouse.up();
    if (pick) {
      await dialog.locator(".studioAssign").waitFor();
      assert.deepEqual(
        range,
        [310, 311, 312, 313, 314].map((i) => "long" + i),
      );
      assert.deepEqual(await selected(), range);
      await page.keyboard.press("Escape");
      await dialog.locator(".studioAssign").waitFor({ state: "hidden" });
    } else {
      await dialog
        .locator('[data-studio-task="long314"] + [data-studio-task="long310"]')
        .waitFor();
      await button("撤销", dialog).click();
    }
  }
  await targetRow(310).scrollIntoViewIfNeeded();
  await targetRow(310).locator(".studioPick").focus();
  for (let i = 0; i < 26; i++) await page.keyboard.press("ArrowDown");
  assert.ok(
    await targetRow(336)
      .locator(".studioPick")
      .evaluate((el) => el === document.activeElement),
  );
  await page.keyboard.press("Shift+Tab");
  assert.ok(
    await targetRow(335).evaluate((el) => el.contains(document.activeElement)),
  );
  await page.keyboard.press("Tab");
  await targetRow(336).locator(".studioRank").focus();
  for (let i = 0; i < 25; i++) await page.keyboard.press("ArrowDown");
  const focusedRank = await targetRow(336).locator(".studioRank").boundingBox();
  const viewRect = await dialog.locator(".studioView").boundingBox();
  assert.ok(focusedRank.y + focusedRank.height <= viewRect.y + viewRect.height);
  await page.setViewportSize({ width: 740, height: 640 });
  await targetRow(150).scrollIntoViewIfNeeded();
  await toggle.evaluate((el) => el.scrollIntoView({ block: "center" }));
  await toggle.click();
  const riskButton = dialog.getByRole("button", { name: /项需核对/ });
  await riskButton.press("Enter");
  await page.keyboard.press("Escape");
  assert.ok(
    await riskButton.evaluate((el) => el === document.activeElement),
    "取消风险核对应回到原入口",
  );
  for (const n of [499, 150]) {
    await riskButton.click();
    await dialog
      .locator(".studioPanelBody .studioListBtn")
      .filter({ hasText: "长列表" + n })
      .click();
    const target = targetRow(n).locator(".studioBar");
    await target.waitFor();
    assert.ok(
      await targetRow(n)
        .locator(".studioName")
        .evaluate((el) => el === document.activeElement),
      "选择风险后焦点应留在目标任务，而非返回核对入口",
    );
    const bounds = await target.evaluate((el) => {
      const view = el.closest(".studioView"),
        r = el.getBoundingClientRect();
      const left = view
        .querySelector(".studioLabelHead")
        .getBoundingClientRect().right;
      const top = view
        .querySelector(".studioHead")
        .getBoundingClientRect().bottom;
      const bottom =
        view.querySelector(".studioBalance")?.getBoundingClientRect().top ??
        view.getBoundingClientRect().bottom;
      return (
        r.left >= left &&
        r.right <= view.getBoundingClientRect().right &&
        r.top >= top &&
        r.bottom <= bottom
      );
    });
    assert.ok(bounds, "跨月、折叠批次和未排期风险均应定位到可见任务条");
  }
  await page.setViewportSize({ width: 1400, height: 860 });
  async function rebaseRemoteEdit({ data, revision }, action) {
    await call("save", {
      revision,
      data,
      action,
      planning: true,
      resources: true,
      featureTree: true,
      dualDelivery: true,
      dependencyTree: true,
      phaseDependencies: true,
      phaseDeadlines: true,
      studio: true,
    });
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await button("核对新版本", dialog).click();
    await button("重算并核对", dialog).click();
  }
  // Row 150 is selected. Folding during linking preserves that member while
  // only row 50 represents the batch. Scroll far enough to virtualize it.
  await button("连依赖", dialog).click();
  await toggle.click();
  await button("结束连线", dialog).click();
  await dialog.locator(".studioView").evaluate((el) => (el.scrollTop = 0));
  // Move the keyboard cursor away from the fold control without changing
  // the selection. The cursor keeps its own neighbouring rows mounted.
  await targetRow(1).locator(".studioName").focus();
  await targetRow(49).locator(".studioName").waitFor({ state: "detached" });
  const calendarEdit = await call("read");
  calendarEdit.data.calendar["2027-07-17"] = true;
  await rebaseRemoteEdit(calendarEdit, "另一端调整远期工作日");
  assert.match(await dialog.locator(".studioSummary").innerText(), /长列表150/);
  assert.ok(
    await targetRow(50)
      .locator(".studioName")
      .evaluate((name) => {
        const r = name.getBoundingClientRect();
        return (
          document.activeElement === name &&
          name.contains(
            document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2),
          )
        );
      }),
    "原任务隐藏在折叠批次时，回到汇总行并保留当前任务",
  );
  await targetRow(499).scrollIntoViewIfNeeded();
  await targetRow(499).locator(".studioName").click();
  // The selected task disappears in the next version. Replaying the other
  // edits should leave the controls inactive until a new target is chosen.
  const remoteEdit = await call("read");
  const remoteProject = remoteEdit.data.projects[0];
  remoteProject.rootTasks = remoteProject.rootTasks.filter(
    (t) => t.id !== "long499",
  );
  remoteProject.studio.order = remoteProject.studio.order.filter(
    (id) => id !== "long499",
  );
  await rebaseRemoteEdit(remoteEdit, "另一端移除当前任务");
  await dialog.locator(".studioSummary").getByText("请重新选择任务").waitFor();
  const manage = dialog.getByRole("button", { name: /^(管理批次|单项操作)$/ });
  assert.ok(await manage.isDisabled());
  assert.equal(await dialog.locator(".studioBar.ghost").count(), 0);
  await targetRow(498).locator(".studioName").click();
  assert.ok(await manage.isEnabled());
  assert.match(await dialog.locator(".studioSummary").innerText(), /长列表498/);
  await button("退出沉浸排期", dialog).click();
  await button("放弃草稿", dialog).click();
  await page.route("**/api/plan", async (route) => {
    const response = await route.fetch(),
      json = await response.json();
    if (json.me) {
      json.me.manager = false;
      json.me.projects = [];
    }
    await route.fulfill({ response, json });
  });
  await page.reload();
  await button("沉浸排期").click();
  await dialog.getByText("只读", { exact: true }).waitFor();
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 740 });
    await checkStudioStatus("只读");
  }
  await page.setViewportSize({ width: 1400, height: 860 });
  await row(7).locator(".studioBar").click();
  await row(0).locator(".studioBar").click();
  assert.equal(
    await dialog
      .getByRole("button", { name: /^(管理批次|单项操作)$/ })
      .isDisabled(),
    true,
  );
  assert.equal(await dialog.locator(".studioPanel").count(), 0);
  assert.equal(await button("预览更改", dialog).isDisabled(), true);
  assert.deepEqual(errors, []);
  console.log(
    "划选、批量分人、固定投入、余量排期、优先级与依赖、批次保存及刷新通过",
  );
} finally {
  await browser?.close();
  server.closeAllConnections();
  server.close();
  db.close();
  Date.now = realNow;
}
