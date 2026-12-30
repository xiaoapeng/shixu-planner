import { studio } from "./studio-wb-fixture.mjs";
import assert from "node:assert/strict";
await studio(
  () => {},
  async ({ openStudio, row, page, dialog, order }) => {
    await row("a").locator(".studioRank").press("ArrowDown");
    const older = await order();
    const viewport = page.viewportSize();
    const bytes = await page.evaluate(() => {
      const key = "isolated-quota-fixture";
      let n = 0;
      for (let i = 2 ** 22; i > 0; i = Math.floor(i / 2)) {
        try {
          sessionStorage.setItem(key, "z".repeat(n + i));
          n += i;
        } catch (e) {
          if (e.name !== "QuotaExceededError") throw e;
        }
      }
      return n;
    });
    await row("c").locator(".studioRank").press("ArrowDown");
    const current = await order();
    const visible = {};
    for (const width of [1280, 390, 320]) {
      await page.setViewportSize({ width, height: 740 });
      visible[width] = (await dialog.innerText()).includes("仅当前页面");
    }
    console.log(visible);
    await page.setViewportSize(viewport);
    console.log(bytes, older, current, (await dialog.innerText()).slice(0, 50));
    await page.evaluate(() =>
      sessionStorage.removeItem("isolated-quota-fixture"),
    );
    page.on("dialog", (d) => d.accept());
    await page.reload();
    await openStudio();
    await row("a").waitFor();
    console.log((await dialog.innerText()).slice(0, 50), await order());
    assert.notDeepEqual(await order(), older, "不应无提示恢复旧草稿");
    assert.ok(
      Object.values(visible).every(Boolean),
      "暂存失败后所有视口需明确提示仅保存在当前页面",
    );
  },
);
