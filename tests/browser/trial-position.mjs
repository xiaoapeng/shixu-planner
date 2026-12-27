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
const now = new Date("2026-12-27T03:00:00Z");
Date.now = () => now.getTime();
let browser;
try {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const url = "http://127.0.0.1:" + server.address().port;
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
  for (const width of [320, 1280]) {
    const mobile = width === 320;
    const page = await browser.newPage({
      viewport: { width, height: 640 },
      isMobile: mobile,
      hasTouch: mobile,
    });
    page.setDefaultTimeout(4200);
    await page.clock.setFixedTime(now);
    const writes = [];
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("request", (req) => {
      if (!req.url().endsWith("/api/plan")) return;
      const op = req.postDataJSON()?.op;
      if (!["read", "list", "poll"].includes(op)) writes.push(op);
    });
    await signIn(page, server);
    await page.goto(url);
    const btn = (name) => page.getByRole("button", { name, exact: true });
    const click = async (el) => (mobile ? el.tap() : el.click());
    // Avoid Playwright automatically scrolling sticky footer controls.
    const hit = async (el) => {
      const r = await el.boundingBox();
      const x = r.x + r.width / 2,
        y = r.y + r.height / 2;
      if (mobile) await page.touchscreen.tap(x, y);
      else await page.mouse.click(x, y);
    };
    await click(btn("排期决策"));
    await page.getByLabel("试排成员").selectOption("p2");
    await click(btn("开始试排"));
    const checked = (name) => page.getByRole("checkbox", { name, exact: true });
    for (const name of ["登录与鉴权", "车控接口定义"])
      await click(checked(name));
    const dialog = page.locator("dialog[open]");
    const scroll = () => dialog.evaluate((el) => el.scrollTop);
    const start = page.getByRole("button", { name: /^核对变更/ });
    assert.equal(await start.isEnabled(), true);
    await dialog.evaluate((el) => (el.scrollTop = 250));
    const before = await scroll();
    assert.ok(before > 0);
    await hit(start);
    const reason = page.getByLabel("发布原因");
    await reason.waitFor();
    const summary = page.locator(".trialGood[role=status]");
    const top = await dialog.locator("header").boundingBox();
    const bottom = await dialog.locator("footer").boundingBox();
    const region = await summary.boundingBox();
    assert.ok(
      region.y >= top.y + top.height - 1 &&
        region.y + region.height <= bottom.y + 1,
      width +
        "px 核对摘要必须首屏可见 " +
        JSON.stringify({ region, top, bottom, scroll: await scroll() }),
    );
    assert.equal(
      await reason.evaluate((el) => el === document.activeElement),
      false,
    );
    await hit(btn("填写发布原因"));
    assert.equal(
      await reason.evaluate((el) => el === document.activeElement),
      true,
    );
    await reason.fill("优先保证登录");
    await page.keyboard.press("Escape");
    await start.waitFor();
    assert.ok(
      Math.abs((await scroll()) - before) < 2,
      "返回调整时滚动位置丢失",
    );
    assert.ok(await checked("车控接口定义").isChecked());
    await hit(start);
    assert.equal(await reason.inputValue(), "优先保证登录");
    await hit(btn("返回调整"));
    assert.ok(Math.abs((await scroll()) - before) < 2);
    const prompt = page.getByRole("alertdialog");
    await page.keyboard.press("Escape");
    await prompt.waitFor();
    assert.ok(
      await btn("继续编辑").evaluate((b) => b === document.activeElement),
    );
    await page.keyboard.press("Escape");
    await prompt.waitFor({ state: "hidden" });
    await page.mouse.click(2, 2);
    await click(btn("继续编辑"));
    assert.ok(await checked("登录与鉴权").isChecked());
    await hit(btn("取消"));
    await click(btn("放弃修改"));
    await dialog.waitFor({ state: "hidden" });
    assert.deepEqual(writes, []);
    assert.deepEqual(errors, []);
    await page.close();
    console.log(width + "px 试排变更摘要、返回原位、关闭保护、未发布 OK");
  }
} finally {
  Date.now = realNow;
  await browser?.close();
  server.closeAllConnections();
  server.close();
  db.close();
}
