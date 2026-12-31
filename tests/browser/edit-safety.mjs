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
const realNow = Date.now;
const start = new Date("2026-12-27T03:00:00Z");
Date.now = () => start.getTime();
const errors = [];
const btn = (el, name) => el.getByRole("button", { name, exact: true });
let browser;
try {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const url = "http://127.0.0.1:" + server.address().port;
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
  async function page() {
    const p = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    p.setDefaultTimeout(6000);
    p.on("pageerror", (e) => errors.push(e.message));
    await p.clock.setFixedTime(start);
    await signIn(p, server);
    await p.goto(url);
    await btn(p, "排期工具").waitFor();
    return p;
  }
  const a = await page();
  const b = await page();
  const dialog = a.locator("dialog[open]");
  const undo = btn(dialog, "撤销调整");
  const amount = dialog.locator(".waveInput input");
  for (const p of [a, b]) {
    await btn(p, "特性树").click();
    await p.locator('[data-tree-id="at0"] .childName').click();
    const input = p.locator(".waveInput input");
    await input.fill(p === a ? "0.25" : "0.5");
    await input.blur();
  }
  await undo.waitFor();
  await btn(b.locator("dialog"), "保存").click();
  await dialog.getByRole("button", { name: /采用最新值/ }).click();
  assert.equal(await amount.inputValue(), "0.5");
  const staleUndo = await undo.count();
  await a.keyboard.press("Control+z");
  const afterShortcut = await amount.inputValue();
  if (staleUndo) errors.push("采用最新值后仍有旧撤回按钮");
  if (afterShortcut !== "0.5") errors.push("快捷键覆盖了他人的排期");
  await amount.fill("0.75");
  await amount.blur();
  await undo.click();
  if ((await amount.inputValue()) !== "0.5")
    errors.push("新调整没有撤回到最新值");
  await dialog
    .locator('input[maxlength="80"]')
    .first()
    .fill("保留合并后的投入");
  await btn(dialog, "保存").click();
  await dialog.waitFor({ state: "hidden" });
  await a.reload();
  await a.locator('[data-tree-id="at0"] .childName').click();
  if ((await amount.inputValue()) !== "0.5")
    errors.push("重新加载后最新投入丢失");
  const formName = dialog.locator('input[maxlength="80"]').first();
  const savedName = await formName.inputValue();
  await formName.fill("临时编辑名称");
  await btn(dialog, "关闭").click();
  await a.getByRole("alertdialog").waitFor();
  await a.keyboard.press("Escape");
  assert.equal(await formName.inputValue(), "临时编辑名称");
  await formName.fill(savedName);
  assert.equal(await dialog.locator("[data-draft]").count(), 0);
  await btn(dialog, "关闭").click();
  await dialog.waitFor({ state: "hidden" });
  await a.locator('[data-tree-id="at0"] .childName').click();
  await amount.fill("0.75");
  await amount.blur();
  const days = dialog.getByLabel("工作量（人日）");
  const original = await days.inputValue();
  await days.fill(String(Number(original) + 1));
  if (await undo.count()) errors.push("工作量变动后仍保留旧撤回");
  await btn(dialog, "取消").click();
  await a
    .getByRole("alertdialog")
    .getByRole("button", { name: "放弃修改" })
    .click();
  await b.close();

  await btn(a, "排期工具").click();
  await a.getByLabel("试排成员").selectOption("p2");
  await btn(a, "开始试排").click();
  const task = (name) => a.getByRole("checkbox", { name, exact: true });
  const first = ["登录与鉴权", "车控接口定义"];
  const second = ["设备注册服务", "消息推送接入"];
  for (const name of first) await task(name).click();
  const review = btn(dialog, "核对变更 · 2 项");
  const reason = a.getByLabel("发布原因");
  await review.click();
  await reason.fill("优先保证登录");
  await btn(dialog, "返回调整").click();
  await review.click();
  assert.equal(await reason.inputValue(), "优先保证登录");
  await btn(dialog, "返回调整").click();
  await dialog.getByLabel("优先保障的任务").selectOption("at1");
  await review.click();
  if (await reason.inputValue()) errors.push("保护目标变化后沿用了旧原因");
  await reason.fill("保护登录与鉴权的交期");
  await btn(dialog, "返回调整").click();
  for (const name of [...first, ...second]) await task(name).click();
  await review.click();
  if (
    (await reason.inputValue()) ||
    !(await btn(dialog, "填写发布原因").isVisible())
  )
    errors.push("更换任务后仍能以旧原因发布");
  await btn(dialog, "返回调整").click();

  const revision = async () =>
    (await db.one("SELECT revision FROM teams WHERE id='demo'")).revision;
  const before = await revision();
  const copy = btn(dialog, "复制方案");
  await copy.click();
  await dialog
    .getByRole("button", { name: /^方案 B ·/, pressed: true })
    .waitFor();
  for (const name of second) assert.ok(await task(name).isChecked());

  // Simulate returning to the tab after Jan 12, when only the first task
  // (ending Jan 18) can still be adjusted in either draft.
  await a.clock.setFixedTime(new Date("2027-01-13T03:00:00Z"));
  await a.evaluate(() => window.dispatchEvent(new Event("focus")));
  await dialog
    .getByRole("alert")
    .filter({
      hasText: `计划版本或日期已更新（V${before} → V${before}）`,
    })
    .waitFor();
  assert.equal(await copy.count(), 0);
  await btn(dialog, "重新计算").click();
  if (!(await dialog.innerText()).includes("移除 1 项无法调整的任务"))
    errors.push("没有说明两个方案共同移除的一项任务");
  for (const letter of ["A", "B"]) {
    await dialog
      .locator(".trialChoices button")
      .filter({ hasText: "方案 " + letter })
      .click();
    assert.ok(await task(second[0]).isChecked());
    assert.equal(await task(second[1]).count(), 0);
    if (
      (await dialog.locator(".trialRows").innerText()).includes(
        "2. 消息推送接入",
      )
    )
      errors.push("方案 " + letter + " 跨日后仍保留不可调整的历史任务");
  }
  assert.equal(await revision(), before);
  assert.deepEqual(errors, []);
  console.log("双窗口冲突撤回、发布原因与跨日预演 OK");
} finally {
  Date.now = realNow;
  await browser?.close();
  server.closeAllConnections();
  server.close();
  db.close();
}
