import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
for (const recover of [false, true])
  await studio(
    (p) => {
      p.rootTasks[1].owner = "p0";
      p.studio = { order: [..."abcd"], batches: [["b"]], fixed: [] };
    },
    async ({ page, row, dialog, btn, read, order, openStudio }) => {
      await row("c").locator(".studioRank").press("ArrowDown");
      await row("b").locator(".studioName").click();
      const field = dialog.getByLabel("批次起点");
      const chars = await page.evaluate(() => {
        let n = 0;
        for (let i = 2 ** 22; i > 0; i = Math.floor(i / 2))
          try {
            sessionStorage.setItem("wb-quota", "x".repeat(n + i));
            n += i;
          } catch (e) {
            if (e.name !== "QuotaExceededError") throw e;
          }
        return n;
      });
      await field.fill("2027-02-16");
      assert.match(await dialog.innerText(), /仅当前页面/);
      await btn("退出沉浸排期").click();
      assert.equal(await btn("保留并退出").isVisible(), false);
      await btn("继续编辑").click();
      await page.evaluate(() => sessionStorage.removeItem("wb-quota"));
      if (recover) {
        await field.fill("2027-02-17");
        await btn("退出沉浸排期").click();
        await btn("保留并退出").click();
        await dialog.waitFor({ state: "hidden" });
      } else page.on("dialog", (d) => d.accept());
      await page.reload();
      await openStudio();
      await row("b").locator(".studioName").click();
      const list = await order(),
        after = await field.inputValue();
      console.log({ recover, chars, list, after });
      assert.deepEqual(list, [...(recover ? "abdc" : "abcd")]);
      assert.equal(after, recover ? "2027-02-17" : "2027-01-01");
      assert.equal((await read()).revision, 2);
    },
  );
