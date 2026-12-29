// Delivery checks. Each invocation starts an empty loopback instance.
import assert from "node:assert/strict";
import { once } from "node:events";
import { makeServer } from "../../portable/server.mjs";
import { connect } from "../../portable/sqlite.mjs";
import { sample } from "../../src/domain/sample.ts";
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
  const url = "http://127.0.0.1:" + server.address().port;
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
  const page = await browser.newPage({
    viewport: { width: 1280, height: 800 },
  });
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await signIn(page, server);
  async function api(op, params) {
    const response = await page.request.post(url + "/api/plan", {
      headers: { origin: url, "x-shixu": "1" },
      data: { op, ...params },
    });
    const value = await response.json();
    assert.ok(response.ok(), value.error);
    return value;
  }
  const { id: group } = await api("create", { name: "测试组" });
  const read = () => api("read", { group });
  async function seed(data) {
    const { revision } = await read();
    await api("save", {
      group,
      revision,
      data,
      action: "交付验收样例",
      featureTree: true,
      planning: true,
      resources: true,
      dependencyTree: true,
      dualDelivery: true,
      phaseDependencies: true,
    });
    assert.equal((await read()).revision, revision + 1);
  }
  const data = sample();
  await seed(data);
  const btn = (name) => page.getByRole("button", { name, exact: true });
  const go = async (view = "", project = "alpha") => {
    await page.goto(url + "/?" + new URLSearchParams({ group, project, view }));
    await page.locator(".team").filter({ hasText: "测试组" }).waitFor();
  };
  const check = (id, pass, detail) => {
    console.log(pass ? "PASS" : "FAIL", id, detail);
    if (!pass) process.exitCode = 1;
  };

  console.log("Chrome", browser.version());
  if (process.env.QA_LAYOUT) {
    for (const width of [320, 390, 768, 1024, 1280]) {
      await page.setViewportSize({ width, height: width === 320 ? 568 : 800 });
      for (const view of [
        "",
        "mine",
        "tree",
        "effort",
        "review",
        "workload",
        "calendar",
      ]) {
        await go(view);
        const actual = await page.evaluate(async () => {
          await document.fonts.ready;
          await new Promise((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(resolve)),
          );
          return document.documentElement.scrollWidth;
        });
        check("布局", actual <= width, [width, view || "时间轴", actual]);
      }
    }
  }
  async function checkContrast(id, rules = ["color-contrast"]) {
    await page.addScriptTag({ path: process.env.AXE_PATH });
    const issues = await page.evaluate(async (runOnly) => {
      await document.fonts.ready;
      await Promise.allSettled(
        document.getAnimations()
          .filter((animation) => animation instanceof CSSTransition)
          .map((animation) => animation.finished),
      );
      const result = await window.axe.run({ runOnly });
      return result.violations.map((rule) => ({
        id: rule.id,
        count: rule.nodes.length,
        examples: [...new Set(rule.nodes.map((node) => node.failureSummary))],
      }));
    }, rules);
    check(id, !issues.length, JSON.stringify(issues));
  }
  if (process.env.AXE_PATH) {
    const desktop = page.viewportSize();
    for (const viewport of [
      { width: 320, height: 568 },
      { width: 390, height: 844 },
      desktop,
    ]) {
      await page.setViewportSize(viewport);
      for (const view of ["", "tree", "effort", "workload"]) {
        await go(view);
        await checkContrast(`BB01 ${viewport.width} ${view || "timeline"}`);
      }
    }
    for (const mode of ["热力", "人员时间轴"]) {
      await btn(mode).click();
      await page.getByLabel("人力开始日期").fill("2027-01-04");
      await page
        .locator(".load.over")
        .filter({ hasText: /\d/ })
        .first()
        .waitFor();
      await checkContrast("BB02 " + mode);
    }
    await btn("管理员系统").click();
    await page.getByText(/已有账号可直接添加至工作组/).waitFor();
    await checkContrast("BB03 管理员系统");
  }
  await go("", "beta");
  await btn("我的任务").click();
  await btn("人力管理").click();
  await page.waitForURL(/view=workload/);
  await page.goBack();
  await page.waitForFunction(() => document.title.includes("我的任务"));
  await btn("项目排期").click();
  await page.waitForFunction(() => document.title.includes("时间轴"));
  const selected = new URL(page.url()).searchParams.get("project");
  const expected = data.projects.find((p) => p.id === "beta").name;
  await btn("项目设置").click();
  const editing = await page
    .locator('dialog[open] input[maxlength="80"]')
    .first()
    .inputValue();
  await page.keyboard.press("Escape");
  check(
    "QA01",
    selected === "beta" &&
      (await page.title()).includes(expected) &&
      editing === expected,
    "返回项目 " + selected + "，设置中编辑 " + editing,
  );

  await go();
  await btn("新建特性").click();
  await page.keyboard.press("Tab");
  const focus = await page.evaluate(() => {
    const e = document.activeElement;
    return { hidden: e.hidden, width: e.offsetWidth, height: e.offsetHeight };
  });
  check("QA02", !focus.hidden && focus.width > 0 && focus.height > 0, focus);
  const nameField = page.locator('dialog[open] input[maxlength="80"]').first();
  await nameField.fill("键盘录入验收");
  await nameField.press("Enter");
  await page.locator("dialog[open]").waitFor({ state: "hidden" });
  assert.ok(JSON.stringify((await read()).data).includes("键盘录入验收"));

  // Keep Chromium file chooser interception active before keyboard input.
  const dialogs = [];
  page.on("filechooser", (file) => dialogs.push(file));
  async function importTab(id, label) {
    await page.getByText(label, { exact: true }).focus();
    await page.keyboard.press("Tab");
    const target = await page.evaluate(() => {
      const e = document.activeElement;
      if (e === document.body) return "BODY";
      return (
        e.getAttribute("aria-label") ||
        e.labels?.[0]?.innerText ||
        e.innerText.slice(0, 24) ||
        e.tagName
      );
    });
    const reachable = /导入|恢复组数据/.test(target);
    check(id, reachable, "导出按钮的下一焦点 " + target);
    if (!reachable) return;
    const revision = (await read()).revision;
    assert.equal(
      await btn(target).evaluate((el) => el === document.activeElement),
      true,
    );
    const [chooser] = await Promise.all([
      page.waitForEvent("filechooser"),
      page.keyboard.press(id === "QA03" ? "Enter" : "Space"),
    ]);
    assert.equal(
      await chooser.element().getAttribute("accept"),
      id === "QA03" ? ".csv" : ".json",
    );
    assert.equal(dialogs.length, 1);
    assert.equal(dialogs.pop(), chooser);
    await chooser.setFiles([]);
    assert.equal((await read()).revision, revision);
    assert.equal(await page.locator("[data-draft]").count(), 0);
    assert.equal(await btn("确认覆盖").count(), 0);
  }
  await go("calendar");
  if (process.env.AXE_PATH) {
    await checkContrast("QA07/08", ["color-contrast", "link-in-text-block"]);
  } else {
    console.warn("跳过 BB01–03 和 QA07/08，请设置 AXE_PATH 检查对比度和链接。");
  }
  await importTab("QA03", "导出模板");
  await page.getByRole("button", { name: /账号与数据/ }).click();
  await importTab("QA04", "导出组数据（JSON）");
  await page.keyboard.press("Escape");

  await go("workload");
  await btn("月").click();
  for (const [month, label] of [
    ["2000-01", "上一段人力"],
    ["2099-12", "下一段人力"],
  ]) {
    const field = page.getByLabel("人力月份");
    await field.fill(month);
    assert.equal(await field.inputValue(), month);
    check(
      "QA05",
      await btn(label).isDisabled(),
      month + " " + label + "应禁用",
    );
    const previous = month === "2000-01";
    const inward = btn(previous ? "下一段人力" : "上一段人力");
    assert.ok(await inward.isEnabled());
    await inward.click();
    assert.equal(await field.inputValue(), previous ? "2000-02" : "2099-11");
  }

  const [project] = data.projects;
  const [feature] = project.features;
  feature.tasks = [{ ...feature.tasks[0], days: 0.01, rate: 0.01 }];
  project.features = [feature];
  data.projects = [project];
  await seed(data);
  await go("workload");
  const planned = page.locator(".summary h2").nth(1);
  assert.equal(await planned.innerText(), "0.01 人日");
  await btn("人日").click();
  const months = await planned.innerText();
  check("QA06", months !== "0 人月", "0.01 人日显示为 " + months);
  await go();
  check(
    "QA06 时间轴",
    (await page.locator(".sheet > footer").innerText()).includes("<0.001 人月"),
    "微量非零",
  );
  await go("effort");
  const metrics = page.locator(".demandMetrics .effort");
  check(
    "QA06 项目人力",
    (await metrics.first().innerText()).includes("<0.001 人月"),
    "微量非零",
  );
  assert.match(await metrics.nth(2).innerText(), /^0 人月/);
  assert.deepEqual(errors, []);
} finally {
  await browser?.close();
  server.closeAllConnections();
  server.close();
  db.close();
}
