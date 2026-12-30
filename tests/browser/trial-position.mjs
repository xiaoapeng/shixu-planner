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
  for (const [width, arrival] of [
    [320, "ready"],
    [1280, "ready"],
    [320, "review"],
    [320, "after"],
    [1280, "review"],
  ]) {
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
    await click(btn("排期工具"));
    await page.getByLabel("试排成员").selectOption("p2");
    await click(btn("开始试排"));
    const checked = (name) => page.getByRole("checkbox", { name, exact: true });
    for (const name of ["登录与鉴权", "车控接口定义"])
      await click(checked(name));
    const dialog = page.locator("dialog[open]");
    const undo = btn("撤销试排调整");
    const order = () =>
      dialog
        .locator('.trialRow[data-selected="true"] input[type=checkbox]')
        .evaluateAll((els) => els.map((el) => el.getAttribute("aria-label")));
    const original = await order();
    assert.deepEqual(original, ["登录与鉴权", "车控接口定义"]);
    await click(btn("上移车控接口定义"));
    assert.deepEqual(await order(), [...original].reverse());
    await click(btn("复制方案"));
    await click(btn("清空"));
    assert.deepEqual(await order(), []);
    await page.keyboard.press("Control+z");
    assert.deepEqual(await order(), [...original].reverse());
    await click(btn("重做试排调整"));
    assert.deepEqual(await order(), []);
    await click(undo);
    await click(undo);
    assert.equal(await dialog.locator(".trialChoices button").count(), 1);
    await page.keyboard.press("Meta+z");
    assert.deepEqual(await order(), original);
    const platform = await page.evaluate(() => navigator.platform);
    const redoKey = /Mac|iP(ad|hone|od)/i.test(platform)
      ? "Meta+Shift+z"
      : /^Win/i.test(platform)
        ? "Control+y"
        : "Control+Shift+z";
    await page.keyboard.press(redoKey);
    assert.deepEqual(await order(), [...original].reverse());
    await click(undo);
    const priority = dialog.getByLabel("优先保障的任务");
    await priority.selectOption("at1");
    assert.ok(await btn("重做试排调整").isDisabled());
    const due = dialog.getByLabel("优先交期", { exact: true });
    const defaultDue = await due.inputValue();
    await due.fill("2027-03-15");
    await click(btn("恢复默认日期"));
    assert.equal(await due.inputValue(), defaultDue);
    const afterReset = await page.evaluate(
      () => document.activeElement.tagName,
    );
    await page.keyboard.press("Control+z");
    assert.equal(
      await due.inputValue(),
      "2027-03-15",
      "焦点位于 " + afterReset,
    );
    await page.keyboard.press("Control+z");
    assert.equal(await due.inputValue(), defaultDue);
    const comparison = dialog
      .locator('.coordCompare[aria-busy="false"] .coordOption')
      .first();
    const layout = () =>
      page.evaluate(
        () =>
          new Promise((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(resolve)),
          ),
      );
    // Delay only the last calculation. Let the real worker compute its answer.
    if (arrival !== "ready") {
      await comparison.waitFor();
      await page.evaluate(() => {
        window.Worker = class extends Worker {
          postMessage(...args) {
            window.releaseComparison = () =>
              new Promise((resolve) => {
                this.addEventListener("message", () => resolve(true), {
                  once: true,
                });
                super.postMessage(...args);
              });
          }
        };
      });
    }
    await page.keyboard.press("Control+z");
    assert.equal(await priority.inputValue(), "");
    if (arrival === "ready") await comparison.waitFor();
    else await page.waitForFunction(() => !!window.releaseComparison);
    await layout();
    assert.equal(
      await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
      true,
    );

    const scroll = () => dialog.evaluate((el) => el.scrollTop);
    const start = page.getByRole("button", { name: /^核对变更/ });
    assert.equal(await start.isEnabled(), true);
    await dialog.evaluate((el) => (el.scrollTop = 250));
    const before = await scroll();
    const taskTop = async () =>
      (await dialog.locator(".trialRow").first().boundingBox()).y;
    const originalY = await taskTop();
    assert.ok(before > 0);
    await hit(start);
    const reason = page.getByLabel("发布原因");
    await reason.waitFor();
    await page.keyboard.press("Control+z");
    assert.equal(await reason.isVisible(), true);
    assert.equal(await dialog.locator(".trialRow").count(), 2);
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
    if (arrival === "review") {
      await page.evaluate(() => window.releaseComparison());
      await layout();
    }
    await page.keyboard.press("Escape");
    await start.waitFor();
    if (!mobile || arrival !== "review")
      assert.ok(
        Math.abs((await scroll()) - before) < 2,
        "返回调整时滚动位置丢失",
      );
    if (arrival === "after")
      await page.evaluate(() => window.releaseComparison());
    await comparison.waitFor();
    await layout();
    // On mobile the comparison is above the viewport. Its expansion must
    // change the scroll offset by exactly enough to keep the task in place.
    if (mobile) {
      const y = await taskTop();
      assert.ok(
        Math.abs(y - originalY) < 2,
        `${arrival} 首行任务从 ${originalY} 移到 ${y}`,
      );
    }
    assert.ok(await checked("车控接口定义").isChecked());
    const beforeAgain = await scroll();
    await hit(start);
    assert.equal(await reason.inputValue(), "优先保证登录");
    await hit(btn("返回调整"));
    await start.waitFor();
    assert.ok(Math.abs((await scroll()) - beforeAgain) < 2);
    const prompt = page.getByRole("alertdialog");
    await page.keyboard.press("Escape");
    await prompt.waitFor();
    await page.keyboard.press("Control+z");
    assert.deepEqual(await order(), original);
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
    console.log(
      width + "px " + arrival + " 试排变更摘要、返回原位、关闭保护、未发布 OK",
    );
  }
} finally {
  Date.now = realNow;
  await browser?.close();
  server.closeAllConnections();
  server.close();
  db.close();
}
