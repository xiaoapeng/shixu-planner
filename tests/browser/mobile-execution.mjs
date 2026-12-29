import { signIn } from "../session-client.mjs";
const { chromium } = await import(
  process.env.PLAYWRIGHT_MODULE || "playwright"
);
import { makeServer } from "../../portable/server.mjs";
import { mobileServers } from "../../portable/mobile.mjs";
import { connect } from "../../portable/sqlite.mjs";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
const dir = mkdtempSync(join(tmpdir(), "sx-verify-"));
const file = join(dir, "isolated.sqlite");
const db = connect(file),
  other = connect(file);
const server = makeServer(db);
const phone = mobileServers(other, "127.0.0.1", 20789, 20790);
const errors = [];
let browser;
const listen = async (s, port = 0) => {
  s.listen(port, "127.0.0.1");
  await once(s, "listening");
};
try {
  await listen(server);
  await listen(phone.phone, 20789);
  await listen(phone.control, 20790);
  const url = "http://127.0.0.1:" + server.address().port;
  browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH,
    headless: true,
  });
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 920 },
  });
  const mobile = await browser.newContext({
    ignoreHTTPSErrors: true,
    viewport: { width: 320, height: 680 },
    isMobile: true,
    hasTouch: true,
  });
  async function page(c = ctx) {
    const p = await c.newPage();
    p.setDefaultTimeout(4500);
    p.on("pageerror", (e) => errors.push(e.stack));
    return p;
  }
  const a = await page(),
    m = await page(mobile);
  const btn = (p, name) => p.getByRole("button", { name, exact: true });
  const dialog = (p) => p.locator("dialog[open]");
  const api = async (p, op, body = {}) =>
    p.evaluate(
      async ({ op, body }) => {
        const r = await fetch("/api/plan", {
          method: "POST",
          headers: { "content-type": "application/json", "x-shixu": "1" },
          body: JSON.stringify({ op, group: "demo", ...body }),
        });
        if (!r.ok) throw Error(op + " " + r.status);
        return r.json();
      },
      { op, body },
    );
  const live = (p) =>
    p
      .locator(".synced")
      .filter({ hasText: "实时同步" })
      .waitFor({ state: "attached" });
  await signIn(a, server);
  await a.goto(url);
  await live(a);
  console.log("desktop SSE connected");
  const pw = crypto.randomUUID();
  const { code } = await api(a, "invite", { revision: 1 });
  await m.goto(phone.mobile + "/register");
  await m.locator("[name=name]").fill("测试成员");
  await m.locator("[name=password]").fill(pw);
  await m.locator("[name=code]").fill(code);
  await btn(m, "注册并加入工作组").click();
  await live(m);
  const admin = await api(a, "read");
  const account = admin.work.accounts.find((u) => u.name === "测试成员");
  assert.ok(account);
  await api(a, "bind", {
    revision: admin.revision,
    person: "p2",
    account: account.id,
  });
  await m.goto(phone.mobile + "/");
  await m.locator(".minePage").waitFor();
  assert.equal(new URL(m.url()).searchParams.get("view"), "mine");
  await btn(m, "全部").tap();
  const mine = m.locator(".mineEntry").filter({ hasText: "登录与鉴权" });
  await mine.waitFor();
  const first = await api(m, "read");
  assert.equal(first.work.accounts, undefined);
  assert.equal(first.me.manager, false);
  assert.equal(first.me.projects.length, 0);
  const screenshot = async (name) => {
    if (process.env.SHIXU_STAGE === "mine")
      await m.screenshot({
        path: "work/my-release/" + name + ".png",
        animations: "disabled",
      });
  };
  await screenshot("tasks");
  await mine.tap();
  const d = dialog(m);
  await btn(d, "报告阻塞").tap();
  await d.getByLabel("反馈说明").fill("测试设备未到");
  const remaining = d.getByLabel("剩余工作量（人日）");
  await remaining.pressSequentially("0.123");
  await btn(d, "申请完成").tap();
  assert.equal(await remaining.inputValue(), "0.123");
  assert.equal(await remaining.evaluate((el) => el.checkValidity()), false);
  await d.getByLabel("剩余工作量（人日）").fill("1.25");
  await screenshot("blocked");
  assert.ok(await d.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
  await btn(d, "保存反馈").tap();
  await d.waitFor({ state: "hidden" });
  assert.deepEqual((await api(a, "read")).data, first.data);
  await btn(a, "我的任务").click();
  await btn(a, "执行反馈").click();
  await a.locator(".mineEntry").filter({ hasText: "测试设备未到" }).waitFor();
  await mine.tap();
  for (const text of ["1.250", "1.25e0", " 1.25"]) {
    await remaining.fill(text);
    await remaining.blur();
    assert.equal(await d.locator(".executionForm[data-draft]").count(), 1);
    assert.ok(await btn(d, "保存反馈").isDisabled());
    await m.keyboard.press("Escape");
    await btn(m.getByRole("alertdialog"), "继续编辑").tap();
    assert.equal(await remaining.inputValue(), text);
  }
  await remaining.fill("1.25");
  await d.getByLabel("反馈说明").fill(" 测试设备未到 ");
  await d.getByLabel("反馈说明").blur();
  assert.equal(await btn(d, "保存反馈").isDisabled(), true);
  assert.equal(await d.locator("[data-draft]").count(), 0);
  await btn(d, "恢复进行").tap();
  await d.getByLabel("反馈说明").fill("保留输入");
  const edit = async (patch) => {
    const { revision, data } = await api(a, "read");
    Object.assign(data.projects[0].features[0].tasks[1], patch);
    return api(a, "save", {
      revision,
      data,
      featureTree: true,
      planning: true,
      resources: true,
      dependencyTree: true,
    });
  };
  await edit({ start: "2027-01-07" });
  await edit({ start: "2027-01-08" });
  await btn(d, "载入最新记录").waitFor();
  assert.equal(await btn(d, "保存反馈").isDisabled(), true);
  assert.equal(await d.getByLabel("反馈说明").inputValue(), "保留输入");
  await m
    .locator(".executionUpdates li")
    .filter({ hasText: /交期.*2027-01-13/ })
    .waitFor({ state: "attached" });
  assert.equal(await m.locator(".executionUpdates li").count(), 1);
  await btn(d, "保留输入继续编辑").tap();
  assert.equal(await d.getByLabel("反馈说明").inputValue(), "保留输入");
  assert.equal(await btn(d, "保存反馈").isEnabled(), true);
  await api(m, "progress", {
    revision: (await api(m, "read")).revision,
    task: "at1",
    status: "blocked",
    note: "另一台设备更新了阻塞原因",
  });
  await d.getByText("另一台设备更新了阻塞原因", { exact: true }).waitFor();
  assert.equal(await btn(d, "保留输入继续编辑").count(), 0);
  assert.equal(await d.getByLabel("反馈说明").inputValue(), "保留输入");
  assert.equal(await btn(d, "保存反馈").isDisabled(), true);
  await edit({ owner: "p0" });
  await d.getByText(/原操作已失效/).waitFor();
  assert.equal(await btn(d, "保存反馈").count(), 0);
  await btn(d, "关闭").tap();
  await mine.waitFor({ state: "detached" });
  const state = await api(a, "read");
  assert.equal(state.work.progress.length, 0);
  await api(a, "bind", { revision: state.revision, person: "p2", account: "" });
  await m.getByText("账号尚未关联成员").waitFor();
  assert.equal(await m.locator(".executionUpdates").count(), 0);
  await m.goto(phone.mobile + "/?group=demo&project=alpha&view=tree");
  await btn(m, "特性树").waitFor();
  assert.equal(new URL(m.url()).searchParams.get("view"), "tree");
  const otherTab = await page(mobile);
  await otherTab.goto(phone.mobile + "/");
  await live(otherTab);
  await btn(m, "账号与数据 · 测试成员").tap();
  m.once("dialog", (d) => d.dismiss());
  await btn(dialog(m), "退出登录").tap();
  assert.ok((await api(m, "read")).me);
  m.once("dialog", (d) => d.accept());
  await btn(dialog(m), "退出登录").tap();
  for (const tab of [m, otherTab]) {
    await tab.waitForURL(phone.mobile + "/login");
    await btn(tab, "登录").waitFor();
    assert.equal(await tab.locator(".user").count(), 0);
  }
  await m.goBack();
  await btn(m, "登录").waitFor();
  assert.equal(await m.locator(".user").count(), 0);
  await m.locator("[name=name]").fill("测试成员");
  await m.locator("[name=password]").fill(pw);
  await btn(m, "登录").tap();
  await live(m);
  assert.equal((await api(m, "read")).me.id, account.id);
  assert.deepEqual(errors, []);
  console.log("手机注册、关联、只读反馈、跨会话变更、改派与解绑生效");
} finally {
  await browser?.close();
  phone.stop();
  server.closeAllConnections();
  server.close();
  db.close();
  other.close();
  rmSync(dir, { recursive: true, force: true });
}
