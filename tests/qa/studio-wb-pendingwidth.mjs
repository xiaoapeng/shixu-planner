import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
await studio(
  () => {},
  async ({ row, dialog, btn, page }) => {
    await page.evaluate(() => {
      let n = 0;
      for (let i = 2 ** 22; i >= 1; i = Math.floor(i / 2)) {
        try {
          sessionStorage.setItem("fill-isolated", "a".repeat(n + i));
          n += i;
        } catch (e) {
          if (e.name !== "QuotaExceededError") throw e;
        }
      }
    });
    await row("a").locator(".studioRank").press("ArrowDown");
    await page.route("**/api/plan", (route) =>
      route.request().postDataJSON().op === "save"
        ? route.abort("failed")
        : route.continue(),
    );
    await btn("预览更改").click();
    await btn("确认保存").click();
    await dialog.locator("[data-save-pending=true]").waitFor();
    await page.keyboard.press("Escape");
    const results = [];
    for (const width of [320, 360, 390, 430, 431, 568, 1280]) {
      await page.setViewportSize({ width, height: width === 568 ? 320 : 810 });
      const status = await dialog
        .locator(".studioTitle small")
        .evaluate((el) => {
          const box = el.getBoundingClientRect();
          return {
            text: el.innerText,
            visible: el.clientWidth,
            content: el.scrollWidth,
            right: box.right,
          };
        });
      results.push({ width, ...status });
    }
    console.log(results);
    assert.ok(
      results.every(
        (r) =>
          r.content <= r.visible + 1 &&
          r.right <= r.width &&
          r.text.includes("仅当前页面"),
      ),
    );
  },
);
