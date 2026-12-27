import assert from "node:assert/strict";
import { once } from "node:events";
import { makeServer } from "../../portable/server.mjs";
import { connect } from "../../portable/sqlite.mjs";
import { handle } from "../../src/server/service.ts";

const { chromium } = await import(
  process.env.PLAYWRIGHT_MODULE || "playwright"
);
process.env.SHIXU_AUTH = "proxy";
const db = connect(":memory:");
const server = makeServer(db);
const manager = { id: "lead", name: "管理者" };
const member = { id: "account-a", name: "同名" };
const other = { id: "account-b", name: "同名" };
const request = async (user, op, args) => {
  const res = await handle(db, user, { group: "demo", op, ...args }, "");
  const result = await res.json();
  assert.ok(res.ok, result.error);
  return result;
};
const button = (scope, name) =>
  scope.getByRole("button", { name, exact: true });
const row = (page, id) => page.locator('[data-rel-row="' + id + '"]');
const pool = (page, name) =>
  page.locator(".peopleReport tbody tr").filter({ hasText: name });
const fits = async (el) =>
  assert.ok(await el.evaluate((e) => e.scrollWidth <= e.clientWidth + 1));
let browser;
try {
  const { data, revision } = await request(manager, "read");
  data.people[7].name = data.people[6].name;
  data.projects[0].features[0].tasks[0].days = 9;
  await request(manager, "save", { data, revision, resources: true });
  await request(member, "join");
  await request(other, "join");
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const url = "http://127.0.0.1:" + server.address().port;
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
  const errors = [];
  async function pageFor(user, phone = false) {
    const page = await browser.newPage({
      isMobile: phone,
      hasTouch: phone,
      viewport: phone
        ? { width: 320, height: 680 }
        : { width: 1380, height: 900 },
      extraHTTPHeaders: {
        "x-employee-id": user.id,
        "x-employee-name": encodeURIComponent(user.name),
      },
    });
    page.setDefaultTimeout(5500);
    page.on("pageerror", (e) => errors.push(e.message));
    await page.clock.setFixedTime(new Date("2027-01-06T00:00:00Z"));
    await page.goto(url + "/?group=demo&project=alpha");
    await row(page, "at0").waitFor();
    return page;
  }
  async function people(page) {
    await button(page, "人力管理").click();
    await button(page, "人力池").click();
    await pool(page, "林晓").waitFor();
  }
  const laptop = await pageFor(manager);
  const phone = await pageFor(manager, true);
  for (const width of [430, 390, 320]) {
    await phone.setViewportSize({ width, height: 680 });
    const first = row(phone, "at0");
    await first.getByText("计划进行中", { exact: true }).waitFor();
    await first.locator(".executionStatus").getByText("未开始").waitFor();
    await fits(first.locator(".planMeta"));
    await button(phone, "特性树").tap();
    await fits(phone.locator(".tree"));
    await button(phone, "时间轴").tap();
  }
  await people(laptop);
  await people(phone);
  assert.match(await pool(phone, "王磊").first().innerText(), /p6/);
  assert.match(await pool(phone, "王磊").last().innerText(), /p7/);
  const dialog = phone.locator("dialog[open]");
  await button(pool(laptop, "陈宇"), "关联账号").click();
  await laptop.getByLabel("组内账号").selectOption(other.id);
  await button(pool(phone, "林晓"), "关联账号").tap();
  await fits(phone.locator(".peopleReport .tableWrap"));
  await fits(dialog);
  for (const account of [member, other]) {
    assert.match(
      await dialog.locator('option[value="' + account.id + '"]').innerText(),
      new RegExp("同名.*" + account.id),
    );
  }
  await dialog.getByLabel("组内账号").selectOption(member.id);
  await button(dialog, "确认关联").tap();
  await dialog.waitFor({ state: "hidden" });
  assert.match(await pool(phone, "林晓").innerText(), /已关联/);
  await laptop
    .locator("dialog")
    .getByText(/版本已更新/)
    .waitFor();
  assert.ok(await button(laptop, "确认关联").isDisabled());
  assert.equal(await laptop.getByLabel("组内账号").inputValue(), other.id);
  await laptop.keyboard.press("Escape");
  await button(pool(phone, "陈宇"), "关联账号").tap();
  const occupied = dialog.locator('option[value="' + member.id + '"]');
  assert.equal(await occupied.evaluate((option) => option.disabled), true);
  assert.match(await occupied.innerText(), /林晓/);
  await button(dialog, "取消").tap();
  const viewer = await pageFor(member, true);
  const mine = row(viewer, "at0");
  const execution = mine.locator(".executionStatus");
  await execution.getByText("未开始").waitFor();
  await mine.locator(".planState").waitFor();
  assert.equal(await row(viewer, "at1").locator(".executionStatus").count(), 0);
  await execution.tap();
  await viewer.locator("dialog[open]").waitFor();
  await viewer.keyboard.press("Escape");
  await button(viewer, "特性树").tap();
  await fits(viewer.locator(".tree"));
  await execution.tap();
  await viewer.locator("dialog[open]").waitFor();
  await viewer.keyboard.press("Escape");
  await people(viewer);
  assert.match(await pool(viewer, "林晓").innerText(), /我的账号/);
  assert.equal(await viewer.locator(".peopleReport .bindingAction").count(), 0);
  const state = await request(member, "read");
  assert.deepEqual(state.me.projects, []);
  assert.equal(state.me.manager, false);
  await button(laptop, "项目排期").click();
  const task = row(laptop, "at0");
  await task.locator(".childName").click();
  const editor = laptop.locator("dialog[open]");
  assert.match(
    await editor.locator('option[value="p7"]').first().innerText(),
    /王磊.*p7/,
  );
  const draft = editor.locator("input").first();
  await draft.fill("未保存的编辑草稿");
  await request(member, "progress", {
    revision: state.revision,
    task: "at0",
    status: "blocked",
    note: "需确认",
  });
  await task.locator(".executionStatus").getByText("受阻").waitFor();
  await editor.getByText(/执行状态.*受阻/).waitFor();
  assert.equal(await draft.inputValue(), "未保存的编辑草稿");
  await editor.getByRole("combobox", { name: "负责人" }).selectOption("p1");
  await editor.getByText(/反馈.*失效/).waitFor();
  await button(editor, "取消").click();
  await laptop
    .getByRole("alertdialog")
    .getByRole("button", { name: "放弃修改" })
    .click();
  await button(phone, "项目排期").tap();
  await row(phone, "at0")
    .locator(".executionStatus")
    .getByText("受阻")
    .waitFor();
  await people(phone);
  await pool(phone, "林晓").getByText("已关联", { exact: false }).first().tap();
  await dialog.getByText(/反馈.*失效/).waitFor();
  await button(dialog, "解除关联").tap();
  await dialog.waitFor({ state: "hidden" });
  await task.locator(".executionStatus").getByText("未开始").waitFor();
  await pool(viewer, "林晓")
    .getByText(/我的账号/)
    .waitFor({ state: "hidden" });
  assert.equal((await request(member, "read")).work.person, undefined);
  assert.deepEqual(errors, []);
  console.log(
    "账号关联、同名与占用、旧草稿、执行状态可见性、改派提示和手机解绑通过",
  );
} finally {
  await browser?.close();
  server.closeAllConnections();
  server.close();
  db.close();
}
