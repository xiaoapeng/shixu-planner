import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, rmSync, readdirSync } from "node:fs";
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
const phone = mobileServers(other, "127.0.0.1", 21789, 21790);
const errors = [];
let browser;
try {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  phone.phone.listen(21789, "127.0.0.1");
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
  await mobile.goto(phone.mobile);
  await form(desktop, password, true);
  await btn(desktop, "账号与数据 · admin").waitFor();
  await form(mobile, replacement, true);
  await mobile.getByText(/站点状态已变化/).waitFor();
  await form(mobile, password);
  await btn(mobile, "账号与数据 · admin").waitFor();
  const invite = (await request(desktop, "invite", { revision: 1 })).value;
  const guest = await browser.newPage();
  await guest.goto(url + "/register");
  await guest.locator("[name=name]").fill("受邀同事");
  await guest.locator("[name=password]").fill(replacement);
  await guest.locator("[name=code]").fill(invite.code);
  await btn(guest, "注册并加入工作组").click();
  await btn(guest, "账号与数据 · 受邀同事").waitFor({ timeout: 6000 });
  assert.equal((await request(guest, "read")).value.admin, false);
  assert.equal(await btn(guest, "管理员系统").count(), 0);
  assert.equal(
    await guest.evaluate(
      async () =>
        (
          await fetch("/member", {
            method: "POST",
            body: new URLSearchParams({ mode: "inspect" }),
          })
        ).status,
    ),
    403,
  );
  await btn(mobile, "账号与数据 · admin").tap();
  await btn(mobile.locator("dialog"), "管理员系统").tap();
  await btn(mobile, "安全设置").tap();
  await btn(mobile, "恢复出厂设置").tap();
  await mobile.getByText(/将删除全部 1 个工作组/).waitFor();
  assert.ok(
    await mobile
      .locator("dialog[open]")
      .evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
  );
  const reset = async (pw) => {
    await mobile.getByLabel("当前 admin 密码").fill(pw);
    await mobile.getByLabel(/输入「恢复出厂设置」/).fill("恢复出厂设置");
    await btn(mobile, "备份并清空整个站点").tap();
  };
  await reset(replacement);
  await mobile.getByText("管理员密码错误", { exact: true }).waitFor();
  await reset(password);
  for (const page of [desktop, mobile, guest]) {
    await btn(page, "设置密码并登录").waitFor({ timeout: 8000 });
    assert.equal((await request(page, "read")).status, 401);
  }
  assert.equal(
    readdirSync(join(dir, "factory-backups")).filter((f) =>
      f.endsWith(".sqlite"),
    ).length,
    1,
  );
  await form(mobile, replacement, true);
  await btn(mobile, "账号与数据 · admin").waitFor();
  const first = (await request(mobile, "read")).value;
  assert.equal(first.admin, true);
  assert.equal(first.data.projects.length, 0);
  assert.equal(first.members.length, 1);
  await desktop.goto(url);
  await form(desktop, password);
  await desktop.getByText("管理员密码错误").waitFor();
  await form(desktop, replacement);
  await btn(desktop, "账号与数据 · admin").click();
  desktop.once("dialog", (d) => d.accept());
  await btn(desktop.locator("dialog"), "退出登录").click();
  await desktop.waitForURL(url + "/login");
  assert.equal((await request(mobile, "read")).status, 200);
  assert.deepEqual(errors, []);
  console.log("两端统一登录、初始化竞争、普通成员隔离、重置与重新初始化通过");
} finally {
  await browser?.close();
  phone.stop();
  server.closeAllConnections();
  server.close();
  other.close();
  db.close();
  rmSync(dir, { recursive: true, force: true });
}
