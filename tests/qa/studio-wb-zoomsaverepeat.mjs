import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const results = [];
for (const repeat of [true, false])
  await studio(
    (p) => {
      p.studio = { order: [..."abcd"], batches: [], fixed: [] };
    },
    async ({ page, dialog, btn, row, read }) => {
      await row("c").locator(".studioRank").press("ArrowDown");
      await btn("预览更改").focus();
      await page.keyboard.down("Enter");
      await btn("确认保存").waitFor();
      const focused = await page.evaluate(
        () => document.activeElement.innerText,
      );
      assert.equal((await read()).revision, 2);
      if (repeat) await page.keyboard.down("Enter");
      await page.keyboard.up("Enter");
      await page.evaluate(
        () =>
          new Promise((r) =>
            requestAnimationFrame(() => requestAnimationFrame(r)),
          ),
      );
      if (
        !(await btn("确认保存")
          .isEnabled({ timeout: 500 })
          .catch(() => false))
      )
        await dialog
          .waitFor({ state: "hidden", timeout: 2500 })
          .catch(() => {});
      const latest = await read();
      const open = await dialog.isVisible();
      const order = latest.data.projects[0].studio.order.join("");
      console.log(
        JSON.stringify({
          repeat,
          focused,
          open,
          order,
          revision: latest.revision,
        }),
      );
      results.push([open, order, latest.revision]);
      if (open) {
        await btn("确认保存").press("Enter");
        await dialog.waitFor({ state: "hidden" });
        assert.equal(
          (await read()).data.projects[0].studio.order.join(""),
          "abdc",
        );
      }
    },
  );
assert.deepEqual(results, [
  [true, "abcd", 2],
  [true, "abcd", 2],
]);
