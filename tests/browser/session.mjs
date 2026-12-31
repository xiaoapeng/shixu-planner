import assert from "node:assert/strict";
import { once } from "node:events";
import { connect } from "../../portable/sqlite.mjs";
import { makeServer } from "../../portable/server.mjs";
const { chromium } = await import(
  process.env.PLAYWRIGHT_MODULE || "playwright"
);
const db = connect(":memory:"),
  dev = connect(":memory:");
const servers = [makeServer(db), makeServer(dev, { development: true })];
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH,
});
try {
  for (const server of servers) {
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
  }
  const [url, other] = servers.map(
    (s) => "http://127.0.0.1:" + s.address().port,
  );
  const context = await browser.newContext();
  context.setDefaultTimeout(4500);
  const page = await context.newPage(),
    second = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const password = crypto.randomUUID();
  async function setup(p, base, pw) {
    await p.goto(base + "/login");
    await p.locator("input[name=password]").first().fill(pw);
    const repeat = p.locator("input[name=repeat]").first();
    await repeat.fill(pw);
    await Promise.all([p.waitForURL(base + "/"), repeat.press("Enter")]);
    await p.goto(base + "/?group=demo&project=alpha");
    await p.locator(".timeRuler").waitFor();
  }
  const poll = async () => {
    const done = page.waitForResponse(
      (r) =>
        r.url().endsWith("/api/plan") &&
        r.request().postDataJSON()?.op === "poll",
    );
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    return (await done).status();
  };
  const read = () => db.one("SELECT revision,data FROM teams WHERE id='demo'");
  await setup(page, url, password);
  const before = await read();
  await setup(second, other, crypto.randomUUID());
  assert.equal(await poll(), 200, "开发环境不能覆盖正式登录");
  const adminExpiry = async () =>
    (await db.one("SELECT expiry FROM security WHERE id LIKE 'session-%'"))
      .expiry;
  // The existing tab sleeps through another tab extending the same login.
  const short = Date.now() + 1400;
  await db.write(
    "UPDATE security SET expiry=? WHERE id LIKE 'session-%'",
    short,
  );
  await poll();
  await page.getByRole("button", { name: "继续使用" }).waitFor();
  const extension = await context.request.post(url + "/member", {
    headers: { origin: url, "x-shixu-session": "renew" },
    form: { mode: "renew", viewer: "standalone-owner", expiry: String(short) },
  });
  assert.equal(extension.status(), 200);
  await page
    .getByRole("button", { name: "继续使用" })
    .waitFor({ state: "hidden" });
  await page.locator(".timeRuler").waitFor();
  assert.equal(await poll(), 200);
  const near = Date.now() + 4 * 60000;
  await db.write(
    "UPDATE security SET expiry=? WHERE id LIKE 'session-%'",
    near,
  );
  await poll();
  const keep = page.getByRole("button", { name: "继续使用" });
  await keep.waitFor();
  assert.equal(await adminExpiry(), near, "聚焦、轮询不能续期");
  await keep.click();
  await keep.waitFor({ state: "hidden" });
  assert.ok((await adminExpiry()) > near);
  await page.locator('[data-rel-row="at1"] .childName').click();
  const input = page.locator("dialog input").first();
  await input.fill("过期后找回的执行项");
  await page.locator("dialog [data-draft]").first().waitFor();
  await context.clearCookies({ name: "sx-local-admin" });
  await page.getByRole("button", { name: "保存", exact: true }).click();
  const lock = page.getByRole("dialog", { name: "登录已过期" });
  await lock.waitFor();
  assert.equal(await input.isVisible(), false);
  await page.keyboard.press("Escape");
  assert.ok(await lock.isVisible());
  const submit = async (pw) => {
    await lock.getByLabel("账号").fill("admin");
    await lock.getByLabel("密码").fill(pw);
    await lock.getByRole("button", { name: "重新登录" }).click();
  };
  await submit(crypto.randomUUID());
  await lock.getByRole("alert").waitFor();
  assert.ok(await lock.isVisible());
  await submit(password);
  await lock.waitFor({ state: "hidden" });
  assert.equal(await input.inputValue(), "过期后找回的执行项");
  assert.deepEqual(await read(), before);
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await page.locator("dialog[open]").waitFor({ state: "hidden" });
  assert.equal((await read()).revision, before.revision + 1);
  assert.ok((await read()).data.includes("过期后找回的执行项"));
  const admin = async (op, fields = {}) => {
    const response = await context.request.post(url + "/api/plan", {
      headers: { origin: url, "x-shixu": "1" },
      data: { op, group: "demo", ...fields },
    });
    assert.ok(response.ok(), op + " " + response.status());
    return response.json();
  };
  const { code } = await admin("invite", { revision: (await read()).revision });
  const mobile = await browser.newPage({
    isMobile: true,
    hasTouch: true,
    viewport: { width: 320, height: 680 },
  });
  mobile.setDefaultTimeout(5000);
  mobile.on("pageerror", (e) => errors.push(e.message));
  const name = "排期测试员",
    pw = crypto.randomUUID();
  await mobile.goto(url + "/register");
  await mobile.locator("[name=name]").fill(name);
  await mobile.locator("[name=password]").fill(pw);
  await mobile.locator("[name=code]").fill(code);
  await mobile.getByRole("button", { name: "注册并加入工作组" }).tap();
  await mobile.locator(".timeRuler").waitFor();
  const state = await admin("read");
  const member = state.members.find((m) => m.name === name);
  const grant = async (projects) =>
    admin("grant", {
      id: member.id,
      revision: (await read()).revision,
      projects,
      manager: false,
    });
  await grant(["alpha"]);
  await mobile.goto(url + "/?group=demo&project=alpha");
  const draft = mobile.locator("dialog input").first();
  const relog = mobile.getByRole("dialog", { name: "登录已过期" });
  const send = async (who, secret) => {
    await relog.getByLabel("账号").fill(who);
    await relog.getByLabel("密码").fill(secret);
    await relog.getByRole("button", { name: "重新登录" }).tap();
  };
  const expire = async () => {
    await db.write(
      "UPDATE security SET expiry=? WHERE id LIKE 'member-session-%'",
      Date.now() - 10,
    );
    await mobile.evaluate(() => window.dispatchEvent(new Event("focus")));
    await relog.waitFor();
    assert.equal(await draft.isVisible(), false);
    if (process.env.SESSION_SCREEN)
      await mobile.screenshot({ path: "outputs/session/locked.png" });
    assert.ok(
      await relog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    );
  };
  const activity = mobile.waitForResponse(
    (r) =>
      r.url().endsWith("/member") &&
      r.request().headers()["x-shixu-session"] === "renew",
  );
  await mobile.locator('[data-rel-row="at1"] .childName').tap();
  assert.equal((await activity).status(), 200);
  await draft.fill("窄屏输入仍保留");
  const initial = await read();
  await mobile.getByRole("button", { name: "取消", exact: true }).tap();
  const stay = mobile.locator("body > dialog.discardPrompt[open] .primary");
  await stay.waitFor();
  assert.ok(await stay.evaluate((button) => button.matches(":focus")));
  // Even a portal outside the app that explicitly opts into visibility must
  // remain hidden behind the lock, with its original draft still mounted.
  await stay.evaluate((button) => (button.style.visibility = "visible"));
  await expire();
  await mobile.keyboard.press("Escape");
  assert.ok(await relog.isVisible());
  assert.equal(
    await stay.evaluate((button) => getComputedStyle(button).visibility),
    "hidden",
  );
  await send("admin", password);
  await relog.getByRole("alert").waitFor();
  assert.equal(await draft.isVisible(), false);
  assert.equal(await stay.isVisible(), false);
  await send(name, pw);
  await relog.waitFor({ state: "hidden" });
  await stay.waitFor();
  assert.ok(await stay.evaluate((button) => button.matches(":focus")));
  await stay.tap();
  assert.equal(await draft.inputValue(), "窄屏输入仍保留");
  assert.deepEqual(await read(), initial);
  await expire();
  // During the lock another editor changes exactly the same field.
  await page.locator('[data-rel-row="at1"] .childName').click();
  await input.fill("另一位编辑保存的内容");
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await page.locator("dialog[open]").waitFor({ state: "hidden" });
  const changed = await read();
  assert.ok(changed.data.includes("另一位编辑保存的内容"));
  await send(name, pw);
  await relog.waitFor({ state: "hidden" });
  assert.equal(await draft.inputValue(), "窄屏输入仍保留");
  await mobile.getByRole("button", { name: /采用最新值/ }).waitFor();
  assert.deepEqual(await read(), changed);
  await expire();
  await grant([]);
  await send(name, pw);
  await mobile.waitForURL(url + "/login");
  assert.equal(await mobile.locator("[data-draft]").count(), 0);
  assert.equal((await read()).data, changed.data);
  await mobile.close();
  // A legacy login has no issue timestamp. Its original expiry is final.
  const legacy = crypto.randomUUID();
  const fixed = Date.now() + 3 * 60000;
  await db.write(
    "INSERT INTO security VALUES (?,?,?)",
    "session-" + legacy,
    "standalone-owner",
    fixed,
  );
  await context.addCookies([{ name: "sx-local-admin", value: legacy, url }]);
  await poll();
  const dismiss = page.getByRole("button", { name: "知道了" });
  await dismiss.waitFor();
  assert.equal(await keep.count(), 0);
  const notice = await page.locator(".sessionReminder").boundingBox();
  const nav = await page.locator(".top nav").boundingBox();
  assert.ok(notice.y >= nav.y + nav.height);
  await dismiss.click();
  await poll();
  assert.equal(await dismiss.count(), 0);
  assert.equal(
    (
      await db.one(
        "SELECT expiry FROM security WHERE id=?",
        "session-" + legacy,
      )
    ).expiry,
    fixed,
  );
  assert.deepEqual(errors, []);
  console.log("双站点、会话失效、原身份恢复、草稿与一次提交通过");
} finally {
  await browser.close();
  for (const s of servers) {
    s.closeAllConnections();
    s.close();
  }
  db.close();
  dev.close();
}
