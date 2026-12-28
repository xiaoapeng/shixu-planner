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
    viewport: { width: 1370, height: 914 },
  });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.setDefaultTimeout(5000);
  await signIn(page, server);
  const url =
    "http://127.0.0.1:" + server.address().port + "/?group=demo&project=alpha";
  await page.goto(url);
  const btn = (name, where = page) =>
    where.getByRole("button", { name, exact: true });
  const dialog = page.locator("dialog[open]");
  const row = (id) => page.locator('[data-rel-row="' + id + '"]');
  const fill = async (name, start) => {
    await btn("新建特性").click();
    await dialog.locator('input[maxlength="80"]').first().fill(name);
    await dialog.getByLabel("开始日期").fill(start);
  };
  async function save() {
    const saved = page.waitForResponse(
      (r) =>
        r.url().endsWith("/api/plan") &&
        r.request().postDataJSON()?.op === "save",
    );
    await btn("保存", dialog).click();
    const response = await saved;
    const result = await response.json();
    assert.equal(response.status(), 200, result.error);
    await dialog.waitFor({ state: "hidden" });
    return result.data.projects[0].rootTasks;
  }
  async function fit(container) {
    const sizes = await container.evaluate((el) => [
      el.scrollWidth,
      el.clientWidth,
    ]);
    assert.ok(sizes[0] <= sizes[1] + 1, "横向溢出 " + sizes);
  }
  const capture = async (name) => {
    if (process.env.DUAL_UI_SCREEN)
      await page.screenshot({ path: "work/dualui-" + name + ".png" });
  };
  await fill("双阶段交付样例", "2027-01-04");
  assert.equal(await dialog.getByLabel("交付模式").inputValue(), "single");
  await dialog.getByLabel("工作量（人日）").fill("5");
  await dialog.getByLabel("交付模式").selectOption("dual");
  assert.equal(await dialog.getByLabel("修复预留（人日）").inputValue(), "1");
  assert.match(
    await dialog.locator(".dualGates").innerText(),
    /2027-01-07[\s\S]+2027-01-14/,
  );
  await btn("分别估算", dialog).click();
  const development = dialog.getByLabel("开发投入（人日）");
  assert.equal(await development.inputValue(), "4");
  await development.fill("4.75");
  await dialog.getByLabel("修复预留（人日）").fill("1.25");
  assert.equal(await dialog.getByLabel("总工作量（人日）").inputValue(), "6");
  assert.equal(await development.inputValue(), "4.75");
  await development.fill("4");
  await dialog.getByLabel("修复预留（人日）").fill("1");
  await btn("按总量分配", dialog).click();
  await dialog.getByLabel("修复安排").selectOption("after");
  assert.match(await dialog.locator(".dualGates").innerText(), /2027-01-15/);
  await dialog.getByLabel("修复安排").selectOption("parallel");
  await dialog.getByRole("slider", { name: "2027-01-12 修复预留" }).click();
  await btn("转为自定义修复", dialog).click();
  assert.equal(await dialog.getByLabel("修复安排").inputValue(), "custom");
  assert.match(
    await dialog.locator(".repairControls").innerText(),
    /2027-01-12/,
  );
  await dialog.getByRole("slider", { name: "2027-01-14 修复预留" }).click();
  await btn("调整当天修复", dialog).click();
  assert.match(
    await dialog.locator(".repairControls").innerText(),
    /2027-01-14/,
  );
  await dialog.getByLabel("修复安排").selectOption("parallel");
  await dialog.getByLabel("修复安排").selectOption("custom");
  const repair = dialog.locator(".repairCurve");
  const bar = repair.getByRole("slider", { name: /2027-01-08 修复/ });
  const amount = dialog.getByLabel("当日修复投入");
  await bar.scrollIntoViewIfNeeded();
  assert.equal(
    await repair
      .locator(".repairDayBox")
      .first()
      .evaluate((el) => getComputedStyle(el, "::after").content),
    "none",
    "选中柱不可套用全页导航下划线",
  );
  const r = await bar.boundingBox();
  await page.mouse.move(r.x + r.width / 2, r.y + r.height * 0.8);
  await page.mouse.down();
  await page.mouse.move(r.x + r.width / 2, r.y + r.height * 0.6, { steps: 5 });
  await page.mouse.up();
  assert.equal(await amount.inputValue(), "0.4");
  assert.equal(await dialog.getByText(/无法在 3600 个工作日/).count(), 0);
  await btn("保存", dialog).click();
  await repair.locator(".repairFix").waitFor();
  assert.equal(
    await dialog.locator(".dualGates").getByText("待调平").count(),
    1,
  );
  await btn("分摊差额", repair).click();
  assert.equal(await amount.inputValue(), "0.4");
  assert.match(await repair.innerText(), /0.15/);
  assert.match(await dialog.locator(".dualGates").innerText(), /2027-01-14/);
  await btn("撤销修复调整", repair).click();
  assert.match(await repair.innerText(), /超出预留 0.2/);
  await page.keyboard.press("Control+z");
  assert.equal(await amount.inputValue(), "0.2");
  const redoKey = await page.evaluate(() =>
    /Mac/i.test(navigator.platform)
      ? "Meta+Shift+z"
      : /^Win/.test(navigator.platform)
        ? "Control+y"
        : "Control+Shift+z",
  );
  await page.keyboard.press(redoKey);
  assert.equal(await amount.inputValue(), "0.4");
  await page.keyboard.press("Control+z");
  await bar.press("ArrowUp");
  assert.equal(await amount.inputValue(), "0.25");
  await page.keyboard.press(redoKey);
  assert.equal(await amount.inputValue(), "0.25", "新的修改应清除旧重做");
  await bar.press("Control+z");
  assert.equal(await amount.inputValue(), "0.2");
  // A rejected number must not hide a later valid preset or undo.
  await amount.fill("1.25");
  await btn("0.5", repair).click();
  assert.equal(await amount.inputValue(), "0.5");
  await btn("撤销草稿修改", dialog).click();
  assert.equal(await amount.inputValue(), "0.2");
  await btn("重做草稿修改", dialog).click();
  assert.equal(await amount.inputValue(), "0.5");
  await btn("撤销草稿修改", dialog).click();
  await btn("增加一天", repair).click();
  assert.equal(await amount.inputValue(), "0");
  await amount.fill("0.2");
  await btn("分摊差额", repair).click();
  assert.match(await dialog.locator(".dualGates").innerText(), /2027-01-15/);
  await btn("移除选中日", repair).click();
  await btn("均摊预留", repair).click();
  await bar.click();
  for (let n = 0; n < 4; n++) await btn("增加一天", repair).click();
  await btn("上一段修复工作日", repair).click();
  await btn("下一段修复工作日", repair).click();
  for (let n = 0; n < 4; n++) await btn("撤销修复调整", repair).click();
  await bar.click();
  await amount.fill("0.4");
  assert.match(
    await dialog.locator(".dualOptions").innerText(),
    /超出预留 0.2 人日/,
  );
  await dialog.getByLabel("当日修复投入").fill("0.2");
  assert.equal(await dialog.getByLabel("开发准出基线").count(), 0);
  assert.equal(await dialog.getByLabel("完整交付基线").count(), 0);
  assert.equal(
    await dialog.getByRole("button", { name: /作基线|清除.*基线/ }).count(),
    0,
  );
  const unit = dialog.getByLabel("测试周期单位");
  await unit.selectOption("calendar");
  await unit.press("Control+z");
  assert.equal(await unit.inputValue(), "work");
  await unit.press(redoKey);
  assert.equal(await unit.inputValue(), "calendar");
  await unit.press("Control+z");
  await fit(dialog);
  await capture("editor");
  const task = (await save()).find((t) => t.name === "双阶段交付样例");
  assert.deepEqual(task.delivery.profile, [0.2, 0.2, 0.2, 0.2, 0.2]);
  assert.equal(task.days, 5);
  assert.equal(task.delivery.releaseBaseline, undefined);
  assert.equal(task.baseline, undefined);
  await btn("全局").click();
  await row(task.id).locator(".dualWave").waitFor();
  await row(task.id)
    .locator(".releaseComparison")
    .waitFor({ state: "attached" });
  assert.match(await row(task.id).innerText(), /准出 1\/7/);
  await row(task.id).scrollIntoViewIfNeeded();
  await capture("timeline");
  const guide = page.locator(".background .readingBand");
  const activeRow = row(task.id);
  await activeRow.locator(".dualBar").hover();
  await guide.first().waitFor();
  assert.deepEqual(
    await guide.evaluateAll((els) => els.map((e) => e.dataset.day)),
    ["2027-01-07", "2027-01-14"],
  );
  assert.equal(await activeRow.getAttribute("data-reading"), "true");
  for (const day of ["2027-01-07", "2027-01-14"]) {
    const head = await page
      .locator('.datesRow .readingBand[data-day="' + day + '"]')
      .boundingBox();
    const tick = await page
      .locator('.timeTicks span[title^="' + day + '"]')
      .boundingBox();
    assert.ok(
      Math.abs(head.x - tick.x) < 1 && Math.abs(head.width - tick.width) < 1,
    );
  }
  await page.mouse.move(1, 1);
  await guide.first().waitFor({ state: "detached" });
  await page.keyboard.press("Tab");
  await activeRow.locator(".childName").focus();
  await guide.first().waitFor();
  await page.keyboard.press("Escape");
  await guide.first().waitFor({ state: "detached" });
  const checkHeight = async () => {
    await row(task.id).scrollIntoViewIfNeeded();
    const box = await row(task.id).boundingBox();
    console.log("双阶段行高", page.viewportSize().width, box.height);
    const regular = await row("at1").boundingBox();
    assert.ok(
      await row(task.id)
        .locator(".planMeta")
        .evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
      "两阶段日期不能挤到执行状态",
    );
    assert.equal(box.height, regular.height, "普通与双阶段执行项必须等高");
    const y = await row(task.id).locator(".bar").boundingBox();
    assert.ok(
      Math.abs(y.y + y.height / 2 - box.y - box.height / 2) < 1.5,
      "排期条居中",
    );
    const start = await row(task.id)
      .locator(".releaseComparison .duePin")
      .boundingBox();
    const end = await row(task.id)
      .locator(".finalComparison .duePin")
      .boundingBox();
    assert.ok(
      Math.abs(start.y + start.height / 2 - y.y) < 3 &&
        Math.abs(end.y + end.height / 2 - y.y - y.height) < 3,
      "准出、交付应位于条形两侧边缘",
    );
    for (const selector of [
      ".releaseMeta",
      ".releaseComparison .duePin",
      ".finalComparison .duePin",
    ]) {
      const marker = await row(task.id).locator(selector).boundingBox();
      assert.ok(
        marker &&
          marker.y >= box.y &&
          marker.y + marker.height <= box.y + box.height,
        selector,
      );
    }
  };
  await checkHeight();
  // Stress the label independently of the demo's single-digit January dates.
  const overflow = await row(task.id)
    .locator(".planLabel")
    .evaluate((source) => {
      const probe = source.cloneNode(true);
      source.after(probe);
      probe.style.cssText = "position:absolute;flex:none";
      probe.querySelector(".releaseMeta").lastChild.textContent = "12/26";
      probe.querySelector("time").lastChild.textContent = "12/31";
      probe.querySelector(".planState").textContent = "计划进行中";
      const meta = probe.querySelector(".pairedDates");
      const widths = [];
      for (let width = 53; width <= 224; width++) {
        probe.style.width = width + "px";
        if (meta.scrollWidth > meta.clientWidth + 1) widths.push(width);
      }
      probe.remove();
      return widths;
    });
  assert.deepEqual(overflow, [], "拖动左栏时双位数日期不应挤出标题");
  await btn("仅执行项").click();
  await page.setViewportSize({ width: 390, height: 844 });
  await checkHeight();
  await page.setViewportSize({ width: 320, height: 800 });
  await checkHeight();
  await page.locator(".toast").waitFor({ state: "hidden", timeout: 12000 });
  await row(task.id).locator(".taskPath").click();
  const details = page.getByRole("dialog", { name: "执行项路径" });
  assert.match(
    await details.innerText(),
    /预计准出.*2027-01-07[\s\S]*预计交付.*2027-01-14/,
  );
  await btn("关闭", details).click();
  await page.setViewportSize({ width: 1370, height: 914 });
  await btn("仅执行项").click();
  await fill("依赖开发准出", "2027-01-08");
  await btn("依赖", dialog).click();
  await dialog.getByLabel("添加前置项").selectOption(task.id);
  const gate = dialog.getByLabel(task.name + "依赖节点");
  const type = dialog.getByLabel(task.name + "依赖类型");
  await gate.selectOption("release");
  await type.selectOption("SS");
  assert.equal(await gate.count(), 0);
  await type.selectOption("FS");
  assert.equal(await gate.inputValue(), "");
  await gate.selectOption("release");
  assert.match(await dialog.locator(".relWhen").innerText(), /准出 2027-01-07/);
  const child = (await save()).find((t) => t.name === "依赖开发准出");
  assert.equal(child.predecessors[0].gate, "release");
  await btn("项目设置").click();
  await dialog.getByLabel("新执行项默认双阶段交付").check();
  const existing = await save();
  assert.equal(existing.find((t) => t.id === child.id).delivery, undefined);
  await btn("新建特性").click();
  assert.equal(await dialog.getByLabel("交付模式").inputValue(), "dual");
  await btn("取消", dialog).click();
  const phone = await browser.newPage({
    viewport: { width: 320, height: 690 },
    isMobile: true,
    hasTouch: true,
  });
  phone.setDefaultTimeout(5000);
  phone.on("pageerror", (e) => errors.push(e.message));
  await signIn(phone, server);
  await phone.goto(url + "&view=tree");
  await phone.locator('[data-rel-row="' + task.id + '"] .childName').tap();
  const mobile = phone.locator("dialog[open]");
  await mobile.locator(".dualOptions").scrollIntoViewIfNeeded();
  await fit(mobile);
  await fit(mobile.locator(".dualOptions"));
  await fit(mobile.locator(".repairCurve"));
  const plot = mobile.locator(".repairDays");
  await plot.evaluate((e) => e.scrollIntoView({ block: "center" }));
  const firstDay = plot.getByRole("slider").first();
  const point = await firstDay.boundingBox();
  const session = await phone.context().newCDPSession(phone);
  const touch = (type, y) =>
    session.send("Input.dispatchTouchEvent", {
      type: "touch" + type,
      touchPoints:
        y === undefined
          ? []
          : [
              {
                x: point.x + point.width / 2,
                y: point.y + point.height * y,
                id: 1,
              },
            ],
    });
  const daily = mobile.getByLabel("当日修复投入");
  for (const end of ["Cancel", "End"]) {
    await touch("Start", 0.8);
    await phone.waitForTimeout(560);
    await touch("Move", 0.5);
    await touch(end);
    await phone.waitForTimeout(90);
    assert.equal(await daily.inputValue(), end === "Cancel" ? "0.2" : "0.5");
  }
  await fit(mobile.locator(".repairCurve"));
  await mobile
    .locator(".repairCurve")
    .evaluate((e) => e.scrollIntoView({ block: "center" }));
  if (process.env.DUAL_UI_SCREEN)
    await phone.screenshot({ path: "work/dualui-phone.png" });
  const visible = await mobile.evaluate((el) => {
    const top = el.querySelector("header").getBoundingClientRect().bottom;
    const bottom = el.querySelector("footer").getBoundingClientRect().top;
    const title = el.querySelector(".repairHead").getBoundingClientRect().top;
    const fix = el.querySelector(".repairFix").getBoundingClientRect().bottom;
    return { title, top, fix, bottom };
  });
  assert.ok(
    visible.title >= visible.top && visible.fix <= visible.bottom,
    JSON.stringify(visible),
  );
  await btn("分摊差额", mobile).tap();
  await btn("均摊预留", mobile).tap();
  assert.equal(await daily.inputValue(), "0.2");
  await mobile.getByLabel("交付模式").selectOption("single");
  await mobile.getByLabel("交付模式").selectOption("dual");
  assert.equal(await mobile.getByLabel("修复安排").inputValue(), "custom");
  assert.equal(await mobile.locator("form[data-draft]").count(), 0);
  // Saving a changed, non-uniform profile must round trip exactly. Visiting
  // a test-only day after the final repair must not create a dirty draft.
  await btn("移除选中日", mobile).tap();
  await btn("分摊差额", mobile).tap();
  const response = phone.waitForResponse(
    (r) =>
      r.url().endsWith("/api/plan") &&
      r.request().postDataJSON()?.op === "save",
  );
  await btn("保存", mobile).tap();
  const result = await (await response).json();
  const changed = result.data.projects[0].rootTasks.find(
    (t) => t.id === task.id,
  );
  assert.deepEqual(changed.delivery.profile, [0.2, 0.27, 0.26, 0.27]);
  assert.equal(changed.days, 5);
  await mobile.waitFor({ state: "hidden" });
  await phone.reload();
  await phone.locator('[data-rel-row="' + task.id + '"] .childName').tap();
  // Wait for ResizeObserver to paginate the nine days at phone width.
  await mobile.locator('button[aria-label="下一段投入"]:enabled').waitFor();
  for (
    let i = 0;
    i < 10 &&
    !(await mobile
      .getByRole("slider", { name: "2027-01-14 修复预留" })
      .count()) &&
    (await btn("下一段投入", mobile).isEnabled());
    i++
  )
    await btn("下一段投入", mobile).tap();
  await mobile.getByRole("slider", { name: "2027-01-14 修复预留" }).tap();
  await btn("调整当天修复", mobile).tap();
  assert.equal(await daily.inputValue(), "0");
  assert.equal(await mobile.locator("form[data-draft]").count(), 0);
  await mobile.getByRole("button", { name: /交付与实际投入/ }).tap();
  await phone.locator("dialog[open]:not(.planner)").waitFor();
  assert.deepEqual(errors, []);
  console.log(
    "双阶段编辑与切换、双节点时间轴、准出依赖、窄屏修复曲线和执行入口通过",
  );
} finally {
  await browser?.close();
  server.closeAllConnections();
  server.close();
  db.close();
}
