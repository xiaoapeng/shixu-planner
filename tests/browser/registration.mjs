import assert from "node:assert/strict";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { skillArchive } from "../../scripts/skill-archive.mjs";
import { signIn } from "../session-client.mjs";
import { makeServer } from "../../portable/server.mjs";
import { connect } from "../../portable/sqlite.mjs";

const { chromium } = await import(
  process.env.PLAYWRIGHT_MODULE || "playwright"
);
const db = connect(":memory:");
const server = makeServer(db);
let browser;
try {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const origin = "http://127.0.0.1:" + server.address().port;
  assert.equal((await fetch(origin + "/shixu-planner.zip")).status, 403);
  browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH,
    headless: true,
  });
  const admin = await browser.newPage({
    viewport: { width: 1220, height: 840 },
  });
  const phone = () =>
    browser.newPage({
      viewport: { width: 360, height: 740 },
      isMobile: true,
      hasTouch: true,
    });
  const member = await phone();
  const invited = await phone();
  const errors = [];
  for (const page of [admin, member, invited]) {
    page.setDefaultTimeout(6000);
    page.on("pageerror", (e) => errors.push(e.name));
  }
  const button = (where, name) =>
    where.getByRole("button", { name, exact: true });
  const fit = async (element) =>
    assert.ok(
      await element.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    );
  const plan = (page, op, args = {}) =>
    page.request.post(origin + "/api/plan", {
      headers: { origin, "x-shixu": "1" },
      data: { op, ...args },
    });
  const fillSecret = async (field, value) => {
    // Playwright can include the argument of a failed fill in its call log.
    await field.fill(value).catch(() => {
      throw Error("未能填写临时凭据");
    });
  };
  await signIn(admin, server);
  await admin.goto(origin);
  await button(admin, "管理员系统").waitFor();
  const { id: group } = await (
    await plan(admin, "create", { name: "协作组" })
  ).json();
  assert.ok(group);
  const invite = await plan(admin, "invite", { group, revision: 1 });
  assert.equal(invite.status(), 200);

  const accepted = { name: "青禾_12", password: crypto.randomUUID() };
  const rejected = { name: "小麦_34", password: crypto.randomUUID() };
  const credentials = async ({ name, password }) => {
    await member.locator("[name=name]").fill(name);
    await fillSecret(member.locator("[name=password]"), password);
  };
  const login = async (applicant) => {
    await member.goto(origin + "/login");
    await credentials(applicant);
    await button(member, "登录").tap();
  };
  let firstReceipt;
  for (const applicant of [accepted, rejected]) {
    await member.goto(origin + "/login");
    await member.getByRole("link", { name: /申请注册/ }).tap();
    await member.waitForURL(origin + "/apply");
    await credentials(applicant);
    await fillSecret(member.locator("[name=repeat]"), applicant.password);
    await member.locator("[name=note]").fill("参与协作二组的排期核对");
    await fit(member.locator("html"));
    await button(member, "提交申请").tap();
    await member.locator("h1").filter({ hasText: "申请已提交" }).waitFor();
    if (applicant === accepted) firstReceipt = await member.context().cookies();
    assert.equal((await plan(member, "list")).status(), 401);
  }
  await login(accepted);
  await member.getByText(/等待管理员审核/).waitFor();
  assert.equal((await plan(member, "list")).status(), 401);

  await button(admin, "管理员系统").click();
  const panel = admin.getByRole("dialog", { name: "管理员系统" });
  await button(panel, "注册申请").click();
  const entry = ({ name }) => panel.getByRole("article", { name, exact: true });
  const form = panel.locator(".registrationForm");
  await entry(accepted).getByText("参与协作二组的排期核对").waitFor();
  await button(entry(accepted), "审批").click();
  assert.ok(await button(form, "同意注册").isDisabled());
  await form.getByLabel("选择工作组").selectOption(group);
  // A concurrent change must force a fresh review of the selected group.
  const renamed = await plan(admin, "renameGroup", {
    group,
    revision: 1,
    name: "协作二组",
  });
  assert.equal(renamed.status(), 200);
  await button(form, "同意注册").click();
  await form.getByText(/工作组已更新/).waitFor();
  await button(form, "刷新申请").click();
  await button(entry(accepted), "审批").click();
  await form.getByLabel("选择工作组").selectOption(group);
  await form.getByText("协作二组", { exact: true }).waitFor();
  await button(form, "同意注册").click();
  await panel
    .locator(".directoryResult")
    .filter({ hasText: "已同意" })
    .waitFor();
  await admin.setViewportSize({ width: 320, height: 720 });
  await entry(rejected).waitFor();
  await fit(panel);
  await button(entry(rejected), "审批").click();
  await fit(panel);
  await button(form, "拒绝申请").click();
  await fit(panel);
  await button(form, "取消").click();
  await button(form, "拒绝申请").click();
  await button(form, "确认拒绝").click();
  await panel
    .locator(".directoryResult")
    .filter({ hasText: "已拒绝" })
    .waitFor();
  await panel.getByRole("heading", { name: /待审批 · 0/ }).waitFor();
  await member.goto(origin + "/apply/submitted");
  await member.getByRole("heading", { name: /申请未通过/ }).waitFor();
  await login(rejected);
  await member
    .getByRole("alert")
    .filter({ hasText: "账号或密码错误" })
    .waitFor();
  assert.equal((await plan(member, "list")).status(), 401);
  await member.context().addCookies(firstReceipt);
  await member.goto(origin + "/login");
  await member.getByRole("link", { name: "查看注册申请进度" }).tap();
  await member.getByRole("heading", { name: /审核已通过/ }).waitFor();
  await login(accepted);
  await button(member, "账号与数据 · " + accepted.name).tap();
  await member.getByText(/协作二组 · 只读成员/).waitFor();
  assert.equal((await plan(member, "read", { group: "demo" })).status(), 403);
  assert.equal((await plan(member, "adminDirectory")).status(), 403);

  // An invite issued before approval still admits a different account.
  await invited.goto(origin + "/login");
  await invited.locator('a[href="/register"]').tap();
  await invited.locator("[name=name]").fill("受邀同事");
  await fillSecret(invited.locator("[name=password]"), crypto.randomUUID());
  await fillSecret(invited.locator("[name=code]"), (await invite.json()).code);
  await button(invited, "注册并加入工作组").tap();
  await button(invited, "账号与数据 · 受邀同事").waitFor();
  console.log(
    "360px 申请、待审拦截、版本冲突、审批与拒绝、默认只读和保留邀请码通过",
  );

  // Exercise the copy action without writing a credential to the host clipboard.
  await member.evaluate(() => {
    let copied = "";
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: async (value) => {
          copied = value;
        },
        readText: async () => copied,
      },
    });
  });
  await button(member, "AI 接入与个人 Token").tap();
  const tokens = member.getByRole("dialog", { name: /个人 Token/ });
  for (const [name, expected] of [
    ["shixu-planner.zip", Buffer.from(skillArchive())],
    ["api-guide.md", readFileSync("public/api-guide.md")],
  ]) {
    const link = tokens.locator('a[download][href="/' + name + '"]');
    const [download] = await Promise.all([
      member.waitForEvent("download"),
      link.tap(),
    ]);
    assert.equal(download.suggestedFilename(), name);
    assert.deepEqual(readFileSync(await download.path()), expected);
  }
  await tokens.getByLabel("用途").fill("排期查询");
  const scope = tokens.getByLabel("权限上限");
  assert.equal(await scope.inputValue(), "read");
  assert.deepEqual(
    await scope
      .locator("option")
      .evaluateAll((options) => options.map((o) => o.value)),
    ["read", "write"],
  );
  await tokens.getByLabel("有效期").selectOption("7");
  await fit(tokens);
  await button(tokens, "创建 Token").tap();
  await button(tokens, "复制 Token").tap();
  await button(tokens, "已复制").waitFor();
  const key = await member.evaluate(() => navigator.clipboard.readText());
  const secret = tokens.getByLabel("新建的个人 Token");
  assert.ok(key && key === (await secret.inputValue()));
  await fit(tokens);
  await button(tokens, "我已保存").tap();
  await secret.waitFor({ state: "detached" });
  await tokens
    .locator(".listRow")
    .filter({ hasText: /排期查询.*只读/ })
    .waitFor();
  const read = (id) =>
    fetch(origin + "/api/plan", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-shixu": "1",
        "x-shixu-token": key,
      },
      body: JSON.stringify({ op: "read", group: id }),
    });
  const result = await read(group);
  assert.equal(result.status, 200);
  assert.equal((await result.json()).me.name, accepted.name);
  assert.equal((await read("demo")).status, 403);
  member.once("dialog", (dialog) => dialog.accept());
  await button(tokens, "撤销").tap();
  await button(tokens, "撤销").waitFor({ state: "detached" });
  assert.equal((await read(group)).status, 401);
  assert.deepEqual(errors, []);
  console.log(
    "普通成员个人 Token 创建、一次显示、复制、跨组拒绝与撤销生效通过",
  );
} finally {
  await browser?.close();
  server.closeAllConnections();
  server.close();
  db.close();
}
