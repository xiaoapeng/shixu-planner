import { signIn } from "../session-client.mjs";
import assert from "node:assert/strict";
import { once } from "node:events";
import { connect } from "../../portable/sqlite.mjs";
import { makeServer } from "../../portable/server.mjs";
const { chromium } = await import(
  process.env.PLAYWRIGHT_MODULE || "playwright"
);
const db = connect(":memory:");
const server = makeServer(db);
let browser;
try {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const url = "http://127.0.0.1:" + server.address().port;
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
  const errors = [];
  const btn = (page, name) => page.getByRole("button", { name, exact: true });
  async function check(label, run, width = 390) {
    const mobile = width < 680;
    const p = await browser.newPage({
      viewport: { width, height: mobile ? 650 : 720 },
      isMobile: mobile,
      hasTouch: mobile,
    });
    p.setDefaultTimeout(3000);
    p.on("pageerror", (e) => errors.push(e.message));
    await signIn(p, server);
    await p.goto(url + "/?group=demo&project=alpha");
    await p.locator(".sheet .row.child").first().waitFor();
    try {
      await run(p);
      console.log("PASS", label);
    } catch (e) {
      errors.push(label + " " + e.message);
      console.log("FAIL", label, e.message);
    } finally {
      await p.close();
    }
  }
  await check("搜索应显示折叠内的匹配，清空恢复折叠", async (p) => {
    const parent = p.locator('[data-rel-row="a"] .featureName');
    await parent.tap();
    await btn(p, "筛选").tap();
    await p.getByPlaceholder("名称、描述或成员").fill("登录与鉴权");
    await btn(p, "完成筛选").tap();
    assert.equal(await p.locator('[data-rel-row="at1"]').count(), 1);
    await btn(p, "筛选").tap();
    await btn(p, "清除搜索").tap();
    await btn(p, "完成筛选").tap();
    assert.equal(await parent.getAttribute("aria-expanded"), "false");
  });
  await check("重复点当前项目不能清掉已设的视图", async (p) => {
    await btn(p, "月").tap();
    await p.locator(".projectName").tap();
    await p.locator(".menu.projects button").first().tap();
    assert.equal(await p.locator(".toolbar .segments .on").innerText(), "月");
  });
  await check(
    "Esc 关最上层筛选，保留全屏和键盘焦点",
    async (p) => {
      await btn(p, "全屏").click();
      const trigger = btn(p, "筛选");
      await trigger.click();
      const filters = p.getByRole("dialog", { name: "筛选特性" });
      await filters.waitFor();
      await p.keyboard.press("Escape");
      await filters.waitFor({ state: "hidden" });
      assert.ok(await btn(p, "退出全屏").isVisible());
      assert.ok(await trigger.evaluate((b) => b === document.activeElement));
      await p.keyboard.press("Escape");
      await p.locator(".projectName").click();
      await p.keyboard.press("Escape");
      assert.equal(await p.locator(".menu.projects").count(), 0);
    },
    1280,
  );
  await check(
    "键盘关闭编辑器，焦点回到原任务",
    async (p) => {
      const task = p.locator('[data-rel-row="at1"] .childName');
      await task.focus();
      await p.keyboard.press("Enter");
      await p.locator("dialog[open]").waitFor();
      await p.keyboard.press("Escape");
      await p.locator("dialog[open]").waitFor({ state: "detached" });
      assert.ok(await task.evaluate((b) => b === document.activeElement));
    },
    1280,
  );
  await check(
    "滚动弹窗背景不移动页面",
    async (p) => {
      await btn(p, "工作日历").click();
      await p.locator(".months").waitFor();
      await p.locator(".top .user").click();
      await p.locator("dialog[open]").waitFor();
      const before = await p.evaluate(() => window.scrollY);
      await p.mouse.move(15, 250);
      await p.mouse.wheel(0, 480);
      await p.waitForTimeout(280);
      assert.equal(await p.evaluate(() => window.scrollY), before);
    },
    1280,
  );
  await check(
    "修改全年末尾日期后可直接撤回、应用",
    async (p) => {
      await btn(p, "工作日历").tap();
      await p.getByLabel("查看月份").selectOption("all");
      await p.locator(".months .month button").last().tap();
      const apply = btn(p, "应用更改");
      await apply.waitFor();
      assert.ok(
        await apply.evaluate((el) => {
          const r = el.getBoundingClientRect();
          return el.contains(
            document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2),
          );
        }),
        "应用更改被卷出屏幕",
      );
      if (process.env.SHIXU_STAGE === "1")
        await p.screenshot({ path: "work/calendar-actions.png" });
      const last = p.locator(".months .month button").last();
      const state = await last.getAttribute("aria-label");
      await btn(p, "撤回上一步").tap();
      assert.notEqual(await last.getAttribute("aria-label"), state);
      assert.equal(await p.locator(".calendarPanel[data-draft]").count(), 0);
      await last.tap();
      await last.tap();
      assert.equal(await p.locator(".calendarPanel[data-draft]").count(), 0);
      await last.tap();
      await btn(p, "放弃更改").tap();
      await p
        .getByRole("alertdialog")
        .getByRole("button", { name: "继续编辑" })
        .tap();
      assert.equal(await last.getAttribute("aria-label"), state);
      const saved = p.waitForResponse(
        (r) =>
          r.url().endsWith("/api/plan") &&
          r.request().postDataJSON()?.op === "save",
      );
      await apply.tap();
      assert.ok((await saved).ok());
      await apply.waitFor({ state: "hidden" });
      await p.reload();
      await p.getByLabel("查看月份").selectOption("12");
      assert.equal(await last.getAttribute("aria-label"), state);
    },
    320,
  );
  await check("紧凑模式定位到个人中心后，提示淡出仍留在该行", async (p) => {
    await btn(p, "视图").tap();
    await p.locator(".compactButton").tap();
    await btn(p, "项目人力").tap();
    await p.locator(".chip").filter({ hasText: "个人中心开发" }).tap();
    const target = p.locator('[data-rel-row="at2"] .childName');
    await target.waitFor();
    await p.waitForTimeout(600);
    const top = (await target.boundingBox()).y;
    await p
      .locator(".sheet .nodeTitle.highlight")
      .waitFor({ state: "hidden", timeout: 5500 });
    assert.ok(await target.isVisible(), "高亮消失时丢失目标行");
    assert.ok(Math.abs((await target.boundingBox()).y - top) < 3);
  });
  assert.deepEqual(errors, []);
} finally {
  await browser?.close();
  server.closeAllConnections();
  server.close();
  db.close();
}
