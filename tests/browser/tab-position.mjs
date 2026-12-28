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
  for (const width of [390, 320, 768, 1280]) {
    const mobile = width <= 830;
    const page = await browser.newPage({
      viewport: { width, height: width === 320 ? 620 : 760 },
      isMobile: mobile,
      hasTouch: mobile,
    });
    page.setDefaultTimeout(4500);
    page.on("pageerror", (e) => errors.push(e.message));
    const btn = (name, scope = page) =>
      scope.getByRole("button", { name, exact: true });
    const press = (el) => (mobile ? el.tap() : el.click());
    await signIn(page, server);
    await page.goto(url + "/?group=demo&project=alpha&view=tree");
    const row = page.locator('[data-tree-id="at0"] .childName');
    await row.waitFor();
    await press(row);
    const dialog = page.locator("dialog[open]").first();
    const tab = (name) => btn(name, dialog);
    await tab("依赖").waitFor();
    const bounds = async () =>
      tab("依赖").evaluate((el) => {
        const d = el.closest("dialog");
        const r = el.getBoundingClientRect();
        return {
          y: r.y,
          bottom: r.bottom,
          top: d.querySelector("header").getBoundingClientRect().bottom,
          scroll: d.scrollTop,
          visible: el.contains(
            document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2),
          ),
        };
      });
    const initial = await bounds();
    // Tap at the visible coordinates. Locator.tap can auto-scroll sticky buttons
    // and hide a broken layout before the browser receives the touch event.
    const tapVisible = async (button) => {
      const b = await button.boundingBox();
      await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2);
    };
    for (const [label, target] of [
      ["依赖", ".dependencyFields"],
      ["自动排期", ".staffing"],
      ["投入排期", "input[maxlength='80']"],
    ]) {
      if (mobile) await tapVisible(tab(label));
      else await press(tab(label));
      const panel = dialog.locator(target).first();
      await panel.waitFor();
      const at = await bounds();
      const y = (await panel.boundingBox()).y;
      assert.ok(
        initial.visible && at.visible && Math.abs(at.y - initial.y) < 2,
        width +
          "px " +
          label +
          " 标签位置变化 " +
          JSON.stringify({ initial, at }),
      );
      assert.ok(
        y >= at.top - 1 && y < at.bottom + 140,
        label + " 内容不可见 " + y,
      );
      if (mobile) {
        if (process.env.SHIXU_STAGE === "1") {
          await page.waitForTimeout(260);
          await page.screenshot({ path: "work/tab" + width + label + ".png" });
        }
        await dialog.evaluate((d) => (d.scrollTop = d.scrollHeight));
        const scrolled = await bounds();
        assert.ok(
          scrolled.visible && Math.abs(scrolled.y - at.y) < 2,
          label + " 滚动后找不到标签",
        );
        await tapVisible(tab(label));
        assert.equal((await bounds()).scroll, scrolled.scroll, label);
      }
    }
    await press(tab("依赖"));
    await press(tab("按树多选"));
    const search = dialog.getByLabel("搜索前置项");
    await search.fill("账号");
    if (width <= 680) {
      await dialog.evaluate((d) => (d.scrollTop = 165));
      const before = await bounds();
      await tapVisible(tab("特性描述"));
      await dialog.locator(".mdExpanded").waitFor();
      await press(tab("返回表单"));
      assert.ok(
        Math.abs((await bounds()).scroll - before.scroll) < 2,
        "描述返回丢失滚动位置",
      );
      assert.equal(await search.inputValue(), "账号");
    }
    await press(tab("关闭"));
    await press(btn("项目排期"));
    assert.ok(await row.isVisible(), "重复点击项目排期离开特性树");
    if (width <= 680) {
      const sheet = page.locator(".sheet .scroll");
      const firstVisible = () =>
        sheet.evaluate((el) => {
          const top = Math.max(
            el.querySelector(".datesRow").getBoundingClientRect().bottom,
            el.querySelector(".matrixHead").getBoundingClientRect().bottom,
          );
          return Array.from(el.querySelectorAll("[data-rel-row]")).find(
            (r) => r.getBoundingClientRect().bottom > top + 1,
          )?.dataset.relRow;
        });
      await sheet.evaluate((el) => (el.scrollTop = 386));
      const anchor = await firstVisible();
      assert.ok(anchor);
      await press(btn("时间轴"));
      assert.equal(await firstVisible(), anchor, "时间轴切换后首条特性变了");
      await press(btn("特性树"));
      assert.equal(await firstVisible(), anchor, "特性树切换后首条特性变了");
      await press(btn("时间轴"));
      await press(btn("视图"));
      const sibling = page.locator(".child[data-rel-row]").nth(4);
      await sibling.evaluate((el) => {
        const panel = el.closest(".scroll");
        const bottom = Math.max(
          ...[".matrixHead", ".datesRow"].map(
            (q) => panel.querySelector(q).getBoundingClientRect().bottom,
          ),
        );
        panel.scrollTop += el.getBoundingClientRect().top - bottom + 5;
      });
      const leaf = await firstVisible();
      assert.equal(leaf, await sibling.getAttribute("data-rel-row"));
      await press(btn("仅执行项"));
      assert.equal(await firstVisible(), leaf, "切换仅执行项后首条任务变了");
      await press(btn("仅执行项"));
      assert.equal(await firstVisible(), leaf, "恢复分组后首条任务变了");
    }
    await page.close();
    console.log(width + "px 编辑页签、滚动与返回 OK");
  }
  assert.deepEqual(errors, []);
} finally {
  await browser?.close();
  server.closeAllConnections();
  server.close();
  db.close();
}
