import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connect } from "../../portable/sqlite.mjs";
import { makeServer } from "../../portable/server.mjs";
import { mobileServers } from "../../portable/mobile.mjs";
const { chromium } = await import(
  process.env.PLAYWRIGHT_MODULE || "playwright"
);
const dir = mkdtempSync(join(tmpdir(), "sx-setup-"));
const file = join(dir, "isolated.sqlite");
const db = connect(file),
  other = connect(file);
const server = makeServer(db);
const phone = mobileServers(other, "127.0.0.1", 21889, 21890);
const errors = [];
let browser;
try {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  phone.phone.listen(21889, "127.0.0.1");
  await once(phone.phone, "listening");
  browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH,
    headless: true,
  });
  const url = "http://127.0.0.1:" + server.address().port;
  const desktop = await browser.newPage();
  const mobile = await browser.newPage({
    viewport: { width: 320, height: 680 },
    isMobile: true,
    hasTouch: true,
    ignoreHTTPSErrors: true,
  });
  for (const page of [desktop, mobile]) {
    page.setDefaultTimeout(6000);
    page.on("pageerror", (e) => errors.push(e.message));
  }
  const btn = (p, name) => p.getByRole("button", { name, exact: true });
  const password = crypto.randomUUID(),
    replacement = crypto.randomUUID();
  const form = async (p, pw, setup = false, name = "admin") => {
    if (!setup) await p.locator("[name=name]").fill(name);
    await p.locator("[name=password]").fill(pw);
    if (setup) await p.locator("[name=repeat]").fill(pw);
    await btn(p, setup ? "设置密码并登录" : "登录").click();
  };
  const request = async (p, op, args = {}) =>
    p.evaluate(
      async ({ op, args }) => {
        const r = await fetch("/api/plan", {
          method: "POST",
          headers: { "x-shixu": "1", "content-type": "application/json" },
          body: JSON.stringify({ op, group: "demo", ...args }),
        });
        return { status: r.status, value: await r.json() };
      },
      { op, args },
    );
  await desktop.goto(url);
  await form(desktop, password, true);
  const home = btn(desktop, "账号与数据 · admin");
  await home.waitFor();
  const invite = (await request(desktop, "invite", { revision: 1 })).value;
  await mobile.goto(phone.mobile + "/register");
  const name = "密保测试";
  const member = btn(mobile, "账号与数据 · " + name);
  await mobile.locator("[name=name]").fill(name);
  await mobile.locator("[name=password]").fill(replacement);
  await mobile.locator("[name=code]").fill(invite.code);
  await btn(mobile, "注册并加入工作组").tap();
  await member.tap();
  const field = (page, name) => page.locator("[name=" + name + "]");
  const close = (p) => btn(p, "关闭").last();
  const prompt = mobile.getByRole("alertdialog");
  const fit = async (p) =>
    assert.ok(
      await p
        .locator("dialog[open]")
        .last()
        .evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    );
  const native = [];
  for (const p of [desktop, mobile])
    p.on("dialog", async (d) => {
      native.push(d.type());
      await d.dismiss();
    });
  await btn(mobile, "修改密码").tap();
  await fit(mobile);
  await field(mobile, "password").fill(replacement);
  await close(mobile).tap();
  await prompt.waitFor();
  assert.ok(
    await prompt.evaluate(
      (el) => el.clientHeight <= el.firstElementChild.offsetHeight + 2,
    ),
    "确认框有多余的垂直留白",
  );
  await fit(mobile);
  await btn(mobile, "继续编辑").tap();
  assert.equal(await field(mobile, "password").inputValue(), replacement);
  await field(mobile, "password").fill("");
  await close(mobile).tap();
  await field(mobile, "password").waitFor({ state: "hidden" });
  await btn(mobile, "修改密码").tap();
  const own = crypto.randomUUID();
  await field(mobile, "password").fill(replacement);
  await field(mobile, "next").fill(own);
  await field(mobile, "repeat").fill(own);
  await btn(mobile, "保存并重新登录").tap();
  await btn(mobile, "登录").waitFor();
  await form(mobile, own, false, name);
  await member.waitFor();
  await btn(desktop, "管理员系统").click();
  await btn(desktop, "安全设置").click();
  await btn(desktop, "恢复出厂设置").click();
  await desktop.getByText(/将删除全部 1 个工作组/).waitFor();
  await close(desktop).click();
  await desktop.locator("dialog").waitFor({ state: "hidden" });
  await btn(desktop, "管理员系统").click();
  await btn(desktop, "安全设置").click();
  await btn(desktop, "重置成员密码").click();
  const reset = desktop.getByRole("dialog", {
    name: "重置成员密码",
    exact: true,
  });
  await reset.getByRole("combobox").selectOption({ index: 1 });
  await reset.getByLabel("当前 admin 密码").fill(password);
  await btn(reset, "生成临时密码").click();
  const temp = await reset.getByLabel("临时密码", { exact: true }).inputValue();
  assert.ok(temp.length >= 16);
  await btn(reset, "完成").click();
  assert.equal((await request(mobile, "read")).status, 401);
  await mobile.goto(phone.mobile);
  await form(mobile, temp, false, name);
  await btn(mobile, "设置新密码").waitFor();
  assert.equal((await request(mobile, "read")).status, 401);
  await mobile.goto(phone.mobile + "/?group=demo");
  await btn(mobile, "设置新密码").waitFor();
  const next = crypto.randomUUID();
  await field(mobile, "next").fill(next);
  await field(mobile, "repeat").fill(next);
  await btn(mobile, "设置新密码").tap();
  await btn(mobile, "登录").waitFor();
  await form(mobile, next, false, name);
  await member.waitFor();
  assert.equal((await request(mobile, "read")).value.admin, false);
  await close(desktop).click();
  await home.click();
  await btn(desktop, "修改密码").click();
  const adminNext = crypto.randomUUID();
  await field(desktop, "password").fill(password);
  await field(desktop, "next").fill(adminNext);
  await field(desktop, "repeat").fill(adminNext);
  await btn(desktop, "保存并重新登录").click();
  await btn(desktop, "登录").waitFor();
  await form(desktop, adminNext);
  await home.waitFor();
  await btn(desktop, "管理员系统").click();
  await btn(desktop, "安全设置").click();
  await btn(desktop, "管理员恢复码").click();
  const recovery = desktop.getByRole("dialog", { name: "管理员恢复码" });
  await recovery.getByLabel("当前 admin 密码").fill(adminNext);
  await btn(recovery, "生成恢复码").click();
  const code = await recovery.getByLabel("一次性恢复码").inputValue();
  assert.ok(code.length >= 40);
  await btn(recovery, "我已保存，关闭").click();
  const forgotten = await browser.newPage({
    ignoreHTTPSErrors: true,
    isMobile: true,
    hasTouch: true,
    viewport: { width: 320, height: 680 },
  });
  forgotten.setDefaultTimeout(6000);
  await forgotten.goto(phone.mobile);
  await forgotten.getByText("忘记密码？", { exact: true }).tap();
  await forgotten.getByRole("link", { name: /找回 admin/ }).tap();
  const last = crypto.randomUUID();
  await field(forgotten, "code").fill(code);
  await field(forgotten, "next").fill(last);
  await field(forgotten, "repeat").fill(last);
  await btn(forgotten, "重设 admin 密码").tap();
  await btn(forgotten, "登录").waitFor();
  await form(forgotten, last);
  await btn(forgotten, "账号与数据 · admin").waitFor();
  await btn(desktop, "登录").waitFor();
  assert.equal((await request(mobile, "read")).status, 200);
  assert.deepEqual(native, []);
  assert.deepEqual(errors, []);
  console.log("双端改密、单次临时密码、强制改密、退出保护及 320px 布局通过");
} finally {
  await browser?.close();
  phone.stop();
  server.closeAllConnections();
  server.close();
  other.close();
  db.close();
  rmSync(dir, { recursive: true, force: true });
}
