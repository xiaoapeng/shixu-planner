import assert from "node:assert/strict";
import { once } from "node:events";
import { makeServer } from "../../portable/server.mjs";
import { connect } from "../../portable/sqlite.mjs";
import { signIn } from "../session-client.mjs";

const { chromium } = await import(
  process.env.PLAYWRIGHT_MODULE || "playwright"
);
const db = connect(":memory:");
const server = makeServer(db);
let browser;
try {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
  const page = await browser.newPage({
    viewport: { width: 1280, height: 800 },
  });
  page.setDefaultTimeout(4000);
  await signIn(page, server);
  const url =
    "http://127.0.0.1:" + server.address().port + "/?group=demo&project=alpha";
  const button = (name) => page.getByRole("button", { name, exact: true });
  const dialog = page.getByRole("dialog");
  const field = (name) => dialog.getByLabel(name, { exact: true });
  async function invalidRedo(input, action = "草稿修改") {
    const initial = await input.inputValue();
    await input.selectText();
    await input.pressSequentially("0.123");
    await button("撤销" + action).click();
    assert.equal(await input.inputValue(), initial);
    await button("重做" + action).click();
    assert.equal(await input.inputValue(), "0.123");
    assert.equal(await input.evaluate((el) => el.checkValidity()), false);
    await button("撤销" + action).click();
    assert.equal(await input.inputValue(), initial);
  }
  async function type(input, text) {
    await input.focus();
    await input.selectText();
    await page.keyboard.press("Backspace");
    assert.equal(await input.inputValue(), "");
    let typed = "";
    for (const key of text) {
      await page.keyboard.press(key);
      typed += key;
      assert.equal(await input.inputValue(), typed);
    }
    await page.keyboard.press("Tab");
    assert.equal(await input.inputValue(), String(Number(text)));
    assert.equal(await input.evaluate((el) => el.checkValidity()), true);
  }
  await page.goto(url);
  await button("新建特性").click();
  for (const label of ["工作量（人日）", "默认投入 / 日"]) {
    const input = field(label);
    await invalidRedo(input);
    for (const value of ["0.5", ".5", "0.05", "0.25"]) await type(input, value);
    await input.selectText();
    await page.keyboard.press("0");
    assert.equal(await input.evaluate((el) => el.checkValidity()), false);
    await type(input, "1");
  }
  async function saveAndRead(name) {
    await dialog.locator('input[maxlength="80"]').first().fill(name);
    await button("保存").click();
    await dialog.waitFor({ state: "hidden" });
    const origin = new URL(url).origin;
    const response = await page.request.post(origin + "/api/plan", {
      headers: { origin, "x-shixu": "1" },
      data: { op: "read", group: "demo" },
    });
    assert.equal(response.status(), 200);
    return (await response.json()).data.projects[0].rootTasks.find(
      (t) => t.name === name,
    );
  }
  for (const text of ["0.01", "0.05"]) {
    await type(field("工作量（人日）"), text);
    await type(field("默认投入 / 日"), text);
    const saved = await saveAndRead("小数" + text);
    assert.equal(saved.days, Number(text));
    assert.equal(saved.rate, Number(text));
    await button("新建特性").click();
  }
  await type(field("工作量（人日）"), "10");
  await dialog.getByLabel("交付模式").selectOption("dual");
  const writes = [];
  page.on("request", (req) => {
    if (req.url().endsWith("/api/plan") && req.postDataJSON()?.op === "save")
      writes.push(req);
  });
  for (const [label, target, correct] of [
    ["总工作量（人日）", "分别估算", "10"],
    ["开发投入（人日）", "按总量分配", "8"],
  ]) {
    const input = field(label);
    await input.fill("8.123");
    await button(target).click();
    assert.equal(await button(target).getAttribute("aria-pressed"), "false");
    assert.equal(await input.inputValue(), "8.123");
    assert.equal(
      await input.evaluate((el) => el.matches(":invalid") && !el.readOnly),
      true,
    );
    await button("保存").click();
    assert.equal(writes.length, 0);
    await type(input, correct);
    await button(target).click();
    assert.equal(await button(target).getAttribute("aria-pressed"), "true");
  }
  const repair = field("修复预留（人日）");
  await invalidRedo(repair);
  await repair.selectText();
  await repair.pressSequentially("0.123");
  const quick = dialog
    .locator(".dualQuick")
    .getByRole("button", { name: "30%", exact: true });
  await quick.click();
  assert.equal(await repair.inputValue(), "3");
  assert.equal(await quick.getAttribute("aria-pressed"), "true");
  await button("撤销草稿修改").click();
  assert.equal(await repair.inputValue(), "0.123");
  assert.equal(await repair.evaluate((el) => el.checkValidity()), false);
  await button("重做草稿修改").click();
  assert.equal(await repair.inputValue(), "3");
  await button("撤销草稿修改").click();
  await button("依赖").click();
  assert.equal(await repair.inputValue(), "0.123");
  assert.equal(await repair.evaluate((el) => el.checkValidity()), false);
  await dialog.getByLabel("交付模式").selectOption("single");
  assert.equal(await dialog.getByLabel("交付模式").inputValue(), "dual");
  await dialog.getByLabel("排期方式").selectOption("event");
  assert.equal(await dialog.getByLabel("排期方式").inputValue(), "");
  await type(field("修复预留（人日）"), ".5");
  const dual = await saveAndRead("修复预留");
  assert.equal(dual.days, 10);
  assert.equal(dual.delivery.repair, 0.5);
  await button("新建特性").click();
  await field("工作量（人日）").fill("20");
  await dialog.getByLabel("交付模式").selectOption("dual");
  for (const separator of [".", ",", "，", "。", "．"]) {
    await repair.fill("15");
    await repair.press("ArrowLeft");
    await repair.pressSequentially(separator);
    assert.deepEqual(
      await repair.evaluate((el) => [
        el.value,
        el.selectionStart,
        el.selectionEnd,
      ]),
      ["1.5", 2, 2],
    );
    await repair.press("2");
    assert.equal(await repair.inputValue(), "1.25");
  }
  assert.equal((await saveAndRead("分隔符位置")).delivery.repair, 1.25);
  const total = field("总工作量（人日）");
  const development = field("开发投入（人日）");
  for (const [input, other, raw, adjusted, days, reserve] of [
    [repair, total, "11", "15", 15, 11],
    [repair, development, "2993", "7", 3000, 2993],
    [development, repair, "2999", "0.75", 2999.75, 0.75],
  ]) {
    await button("新建特性").click();
    await field("工作量（人日）").fill("10");
    await dialog.getByLabel("交付模式").selectOption("dual");
    if (other !== total) await button("分别估算").click();
    await input.fill(raw);
    await input.blur();
    const valid = () => input.evaluate((el) => el.checkValidity());
    assert.equal(await valid(), false);
    await other.fill(adjusted);
    await other.blur();
    assert.equal(await input.inputValue(), raw);
    assert.equal(await valid(), true);
    assert.equal(await total.inputValue(), String(days));
    await button("撤销草稿修改").click();
    assert.equal(await total.inputValue(), "10");
    assert.equal(await input.inputValue(), raw);
    assert.equal(await valid(), false);
    await button("重做草稿修改").click();
    assert.equal(await valid(), true);
    assert.equal(await input.inputValue(), raw);
    const saved = await saveAndRead("动态上限" + raw);
    assert.equal(saved.days, days);
    assert.equal(saved.delivery.repair, reserve);
  }
  await button("新建特性").click();
  await field("工作量（人日）").fill("10");
  await dialog.getByLabel("交付模式").selectOption("dual");
  await repair.fill("11.123");
  await total.fill("15");
  await dialog.locator('input[maxlength="80"]').first().fill("修正精度");
  assert.equal(await repair.inputValue(), "11.123");
  assert.equal(await repair.evaluate((el) => el.checkValidity()), false);
  const beforeSave = writes.length;
  await button("保存").click();
  assert.equal(writes.length, beforeSave);
  assert.equal(
    await repair.evaluate((el) => el === document.activeElement),
    true,
  );
  await repair.fill("11");
  assert.equal((await saveAndRead("修正精度")).delivery.repair, 11);
  await button("新建特性").click();
  await dialog.getByLabel("开始日期").fill("2026-12-21");
  await dialog.locator('input[maxlength="80"]').first().fill("日期退回");
  const daily = field("默认投入 / 日");
  const completion = field("实际完成");
  await daily.selectText();
  await daily.pressSequentially("0.123");
  for (const date of ["2026-12-22", "2026-12-23"]) {
    await completion.fill(date);
    assert.equal(await completion.inputValue(), "");
    assert.equal(await daily.inputValue(), "0.123");
    assert.equal(await daily.evaluate((el) => el.checkValidity()), false);
  }
  await type(daily, "0.75");
  assert.ok(
    await completion.evaluate(
      (el) =>
        el.validity.valid && !el.matches(":invalid") && el.form.checkValidity(),
    ),
  );
  const corrected = await saveAndRead("日期退回");
  assert.equal(corrected.rate, 0.75);
  assert.equal(corrected.actual, undefined);
  await button("新建特性").click();
  await dialog.getByLabel("开始日期").fill("2027-01-04");
  await button("依赖").click();
  const rate = field("默认投入 / 日");
  await rate.selectText();
  await rate.pressSequentially("0.123");
  await button("今天完成").click();
  const actual = field("实际完成");
  assert.equal(await actual.inputValue(), "");
  await actual.fill("2026-12-22");
  assert.equal(await actual.inputValue(), "");
  await dialog.getByLabel("排期方式").selectOption("event");
  assert.equal(await dialog.getByLabel("排期方式").inputValue(), "");
  assert.equal(await rate.isEnabled(), true);
  assert.equal(await rate.inputValue(), "0.123");
  await type(rate, "1");
  await button("投入排期").click();
  const exact = field("2027-01-04 精确投入");
  await exact.selectText();
  await exact.pressSequentially("0.123");
  for (const value of ["2027-01-05", ""]) {
    await dialog.getByLabel("开始日期").fill(value);
    assert.equal(
      await dialog.getByLabel("开始日期").inputValue(),
      "2027-01-04",
    );
    assert.equal(await exact.inputValue(), "0.123");
  }
  await field("工作量（人日）").fill("0.01");
  assert.equal(await exact.inputValue(), "0.123");
  await dialog.getByRole("button", { name: /查看 2027-01-05/ }).click();
  assert.equal(await exact.inputValue(), "0.123");
  assert.equal(await exact.evaluate((el) => el.checkValidity()), false);
  await type(field("2027-01-04 精确投入"), ".5");
  await dialog.getByLabel("交付模式").selectOption("dual");
  await button("分别估算").click();
  await invalidRedo(field("开发投入（人日）"));
  await type(field("开发投入（人日）"), "0.5");
  await type(field("修复预留（人日）"), ".5");
  await dialog.getByLabel("修复安排").selectOption("custom");
  const dailyRepair = field("当日修复投入");
  await dailyRepair.fill("0.123");
  await dialog.locator(".repairDayBox").nth(1).locator("button").last().click();
  assert.equal(await dailyRepair.inputValue(), "0.123");
  await dialog.getByLabel("修复安排").selectOption("parallel");
  assert.equal(await dialog.getByLabel("修复安排").inputValue(), "custom");
  await type(field("当日修复投入"), "0.05");
  await page.goto(url + "&view=workload");
  await button("人力池").click();
  await button("添加成员").click();
  await invalidRedo(field("默认可用人力"));
  for (const value of [".5", "0.05", "0.", "0"])
    await type(field("默认可用人力"), value);
  await button("添加时段").click();
  await type(dialog.locator(".window input").last(), ".5");
  await button("添加时段").click();
  const windows = dialog.getByLabel("时段可用人力");
  await windows.last().selectText();
  await windows.last().pressSequentially("0.123");
  await dialog.locator(".window button.icon").first().click();
  assert.equal(await windows.count(), 1);
  assert.equal(await windows.first().inputValue(), "0.123");
  await dialog.locator(".window button.icon").first().click();
  assert.equal(await windows.count(), 0);
  await button("撤销草稿修改").click();
  assert.equal(await windows.first().inputValue(), "0.123");
  assert.equal(
    await windows.first().evaluate((el) => el.checkValidity()),
    false,
  );
  await type(windows.first(), "0.35");
  await page.goto(url + "&view=effort");
  await button("公共投入").click();
  await button("添加公共投入").click();
  await dialog.getByLabel("投入方式").selectOption("fixed");
  await invalidRedo(field("总工作量（人日）"), "公共投入调整");
  await field("总工作量（人日）").fill("0.123");
  await dialog.getByLabel("投入方式").selectOption("rate");
  assert.equal(await dialog.getByLabel("投入方式").inputValue(), "fixed");
  assert.equal(await field("总工作量（人日）").inputValue(), "0.123");
  await type(field("总工作量（人日）"), ".5");
  await dialog.getByLabel("投入方式").selectOption("rate");
  await dialog.getByLabel("投入方式").selectOption("fixed");
  assert.equal(await field("总工作量（人日）").inputValue(), "0.5");
  async function plan(op, params = {}) {
    const origin = new URL(url).origin;
    const response = await page.request.post(origin + "/api/plan", {
      headers: { origin, "x-shixu": "1" },
      data: {
        op,
        group: "demo",
        featureTree: true,
        planning: true,
        resources: true,
        dependencyTree: true,
        dualDelivery: true,
        phaseDependencies: true,
        phaseDeadlines: true,
        ...params,
      },
    });
    const result = await response.json();
    assert.ok(response.ok(), result.error);
    return result;
  }
  const item = (data) => data.projects[0].features[0].tasks[0];
  const initial = await plan("read");
  Object.assign(item(initial.data), {
    days: 7,
    delivery: {
      repair: 2,
      testDays: 5,
      unit: "work",
      strategy: "custom",
      profile: [1, 1],
    },
  });
  await plan("save", {
    data: initial.data,
    revision: initial.revision,
    action: "双阶段核对",
  });
  for (const calendar of [true, false]) {
    await page.goto(url + "&view=tree");
    await page.locator('[data-tree-id="at0"] .childName').click();
    const load = field(
      calendar ? "2027-01-04 精确投入" : "2027-01-05 精确投入",
    );
    if (calendar) {
      await load.selectText();
      await load.pressSequentially("0.123");
      const repair = field("当日修复投入");
      await button("增加一天").click();
      await repair.fill("0.55");
      await repair.blur();
      await dialog.locator('.repairCurve [role="slider"]').first().click();
      await repair.selectText();
      await repair.pressSequentially("0.456");
      assert.equal(await dialog.locator("input:invalid").count(), 2);
    } else await load.fill("0.123");
    const name = "同步核对" + Number(calendar);
    await dialog.locator('input[maxlength="80"]').first().fill(name);
    const { data, revision } = await plan("read");
    if (calendar) data.calendar["2027-01-04"] = false;
    else item(data).profile = [0.75];
    await plan("save", { data, revision, action: "异端变更" });
    await dialog
      .getByRole("alert")
      .filter({ hasText: "0.123" })
      .waitFor({ timeout: 18000 });
    assert.ok(await button("保存").isDisabled());
    if (calendar)
      assert.ok(
        await dialog
          .getByRole("alert")
          .filter({ hasText: "0.456" })
          .isVisible(),
      );
    await button("撤销本次投入输入").click();
    if (calendar) {
      const repair = field("当日修复投入");
      assert.equal(await repair.inputValue(), "1");
      const sliders = dialog.locator('.repairCurve [role="slider"]');
      await sliders.nth(2).click();
      assert.equal(await repair.inputValue(), "0.55");
      await repair.fill("0.5");
      await sliders.first().click();
      await repair.fill("0.5");
    }
    const current = field("2027-01-05 精确投入");
    assert.equal(await current.inputValue(), calendar ? "1" : "0.75");
    if (calendar) await type(current, "0.35");
    await button("保存").click();
    await dialog.waitFor({ state: "hidden" });
    const saved = item((await plan("read")).data);
    assert.equal(saved.name, name);
    assert.equal(saved.profile[0], calendar ? 0.35 : 0.75);
    assert.deepEqual(saved.delivery.profile, [0.5, 1, 0.5]);
  }
  const other = (data) => data.projects[0].features[0].tasks[2];
  // The working-mode, delivery and repair choices can all be temporarily hidden.
  // A change elsewhere should not erase them, even across panel remounts.
  for (const choice of ["unrelated", "local", "latest"]) {
    await page.goto(url + "&view=tree");
    await page.locator('[data-tree-id="at0"] .childName').click();
    const name = "恢复排期设置 " + choice;
    await dialog.locator('input[maxlength="80"]').first().fill(name);
    const mode = dialog.locator(".modeChoice select");
    const delivery = dialog.locator(".dualChoice select");
    const strategy = dialog.getByLabel("修复安排");
    await strategy.selectOption("after");
    await delivery.selectOption("single");
    await mode.selectOption("unknown");
    const { data, revision } = await plan("read");
    const original = structuredClone(item(data));
    other(data).name = "另一项 " + choice;
    if (choice !== "unrelated") {
      item(data).days = 10;
      delete item(data).delivery;
    }
    await plan("save", { data, revision, action: "核对排期设置" });
    await dialog.getByText(/已合并最新计划/).waitFor({ timeout: 18000 });
    if (choice !== "unrelated")
      await button(
        "排期与实际完成 · " +
          (choice === "latest" ? "采用最新值" : "保留我的修改"),
      ).click();
    if (choice !== "latest") await mode.selectOption("");
    await delivery.selectOption("dual");
    if (choice === "latest") {
      assert.equal(await strategy.inputValue(), "parallel");
      assert.equal(await field("总工作量（人日）").inputValue(), "10");
    } else {
      assert.equal(await strategy.inputValue(), "after");
      await strategy.selectOption("custom");
    }
    await button("保存").click();
    await dialog.waitFor({ state: "hidden" });
    const saved = (await plan("read")).data;
    assert.equal(other(saved).name, other(data).name);
    if (choice === "latest") {
      assert.equal(item(saved).days, 10);
      assert.equal(item(saved).delivery.strategy, "parallel");
    } else assert.deepEqual(item(saved), { ...original, name });
  }
  for (const latest of [true, false]) {
    await page.goto(url + "&view=tree");
    await page.locator('[data-tree-id="at2"] .childName').click();
    const rate = field("默认投入 / 日");
    await rate.selectText();
    await rate.pressSequentially("0.123");
    const exact = dialog.getByLabel(/ 精确投入$/);
    if (latest) {
      await exact.selectText();
      await exact.pressSequentially("0.456");
    }
    const name = latest ? "采用远端排期" : "修正本地排期";
    await dialog.locator('input[maxlength="80"]').first().fill(name);
    const { data, revision } = await plan("read");
    const remote = latest ? 0.75 : 0.6;
    other(data).rate = remote;
    await plan("save", { data, revision, action: "另一端修改默认投入" });
    await button(
      "排期与实际完成 · " + (latest ? "采用最新值" : "保留我的修改"),
    ).click({ timeout: 18000 });
    assert.equal(await rate.inputValue(), latest ? String(remote) : "0.123");
    assert.equal(await rate.evaluate((el) => el.checkValidity()), latest);
    if (latest) assert.equal(await exact.inputValue(), String(remote));
    else await type(rate, "0.35");
    await button("保存").click();
    await dialog.waitFor({ state: "hidden" });
    const saved = other((await plan("read")).data);
    assert.equal(saved.name, name);
    assert.equal(saved.rate, latest ? remote : 0.35);
    assert.ok(!saved.profile?.length);
  }
  for (const [label, key, remote, raw = "0.123"] of [
    ["默认投入 / 日", "rate", 0.6],
    ["工作量（人日）", "days", 6],
    ["修复预留（人日）", "repair", 1.5],
    ["开发投入（人日）", "development", 8],
    ["工作量（人日）", "locked", true],
    ["工作量（人日）", "locked", true, "1.25"],
  ]) {
    const before = await plan("read");
    const target = other(before.data);
    Object.assign(target, { days: 7, rate: 1 });
    if (key === "locked") {
      delete target.delivery;
      delete target.locked;
    }
    if (["repair", "development"].includes(key))
      target.delivery = {
        repair: 2,
        testDays: 2,
        unit: "work",
        strategy: "parallel",
      };
    await plan("save", {
      data: before.data,
      revision: before.revision,
      action: "粘贴核对准备",
    });
    await page.goto(url + "&view=tree");
    await page.locator('[data-tree-id="at2"] .childName').click();
    if (key === "development") await button("分别估算").click();
    const input = field(label);
    await input.selectText();
    await page.keyboard.insertText(raw);
    const name = "核对粘贴" + key + raw;
    await dialog.locator('input[maxlength="80"]').first().fill(name);
    const { data, revision } = await plan("read");
    const t = other(data);
    const getValue = (task) =>
      key === "repair"
        ? task.delivery.repair
        : key === "development"
          ? task.days
          : task[key];
    if (key === "repair") t.delivery.repair = remote;
    else t[key === "development" ? "days" : key] = remote;
    t.description = "另一端修改说明";
    await plan("save", { data, revision, action: "另一端更新排期" });
    const useLatest = button("排期与实际完成 · 采用最新值");
    await useLatest.waitFor({ timeout: 18000 });
    if (key === "locked") {
      await dialog.getByText(/另一端已锁定排期/).waitFor();
      assert.equal(await button("排期与实际完成 · 保留我的修改").count(), 0);
      assert.equal(await input.inputValue(), raw);
      assert.ok(await input.isDisabled());
    }
    assert.ok(await button("保存").isDisabled());
    assert.ok(
      (
        await dialog.locator(".draftReview textarea").first().inputValue()
      ).includes(raw),
    );
    if (key === "days" || key === "repair") {
      await input.fill("0.35");
      assert.ok(await button("保存").isDisabled());
      await button("排期与实际完成 · 保留我的修改").click();
    } else await useLatest.click();
    await button("保存").click();
    await dialog.waitFor({ state: "hidden" });
    const saved = other((await plan("read")).data);
    assert.equal(saved.name, name);
    assert.equal(saved.description, t.description);
    if (key === "locked") assert.equal(saved.days, 7);
    assert.equal(
      getValue(saved),
      key === "days" || key === "repair" ? 0.35 : remote,
    );
  }
  console.log(
    "BB09、BB12 逐键输入、保存回读、切换估算方式、投入与修复波形、人员时段、公共投入通过",
  );
} finally {
  await browser?.close();
  server.closeAllConnections();
  server.close();
  db.close();
}
