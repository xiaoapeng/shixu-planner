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
  await dialog.getByLabel("工作量（人天）").fill("5");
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
  assert.equal(await dialog.getByLabel("总工作量（人天）").inputValue(), "6");
  assert.equal(await development.inputValue(), "4.75");
  await development.fill("4");
  await dialog.getByLabel("修复预留（人日）").fill("1");
  await btn("按总量分配", dialog).click();
  await dialog.getByLabel("修复安排").selectOption("after");
  assert.match(await dialog.locator(".dualGates").innerText(), /2027-01-15/);
  await dialog.getByLabel("修复安排").selectOption("parallel");
  await dialog.getByLabel("修复安排").selectOption("custom");
  await dialog.getByLabel("当日修复投入").fill("0.4");
  assert.match(
    await dialog.locator(".dualOptions").innerText(),
    /超出 0.2 人日/,
  );
  await dialog.getByLabel("当日修复投入").fill("0.2");
  assert.equal(await dialog.getByLabel("开发准出基线").count(), 0);
  assert.equal(await dialog.getByLabel("完整交付基线").count(), 0);
  assert.equal(
    await dialog.getByRole("button", { name: /作基线|清除.*基线/ }).count(),
    0,
  );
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
  if (process.env.DUAL_UI_SCREEN)
    await phone.screenshot({ path: "work/dualui-phone.png" });
  await mobile.getByLabel("交付模式").selectOption("single");
  await mobile.getByLabel("交付模式").selectOption("dual");
  assert.equal(await mobile.getByLabel("修复安排").inputValue(), "custom");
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
