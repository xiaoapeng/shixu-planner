import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const results = [];
for (const mode of ["none", "undo", "cancel"]) {
  await studio(
    (p) => {
      p.from = "2027-01-04";
      p.rootTasks[1].owner = "p0";
      p.studio = { order: [..."abcd"], batches: [["b"]], fixed: [] };
    },
    async ({ page, row, btn, dialog, openStudio, order, read }) => {
      const field = dialog.getByLabel("批次起点");
      const keys = () =>
        page.evaluate(() =>
          Object.keys(sessionStorage)
            .filter((k) => k.startsWith("sx-studio-"))
            .map((k) => (k.endsWith(":hints") ? "hints" : "main"))
            .sort(),
        );
      if (mode !== "none") {
        await row("c").locator(".studioRank").press("ArrowDown");
        if (mode === "undo") await btn("撤销").click();
        else await row("c").locator(".studioRank").press("ArrowUp");
      }
      assert.deepEqual(await order(), [..."abcd"]);
      assert.equal(await btn("预览更改").isEnabled(), false);
      await row("b").locator(".studioName").click();
      await field.fill("2027-02-16");
      const before = await keys();
      if (process.env.STUDIO_CLEAN_RELOAD) {
        await btn("下月").click();
        await page.reload();
      } else {
        if (process.env.STUDIO_CLEAN_ESC) await page.keyboard.press("Escape");
        else await btn("退出沉浸排期").click();
        await dialog.waitFor({ state: "hidden" });
      }
      const after = await keys();
      if (!process.env.STUDIO_CLEAN_REOPEN && !process.env.STUDIO_CLEAN_RELOAD)
        await page.reload();
      await openStudio();
      await row("b").locator(".studioName").click();
      const start = await field.inputValue();
      const canUndo = await btn("撤销").isEnabled();
      await btn("确认落位").click();
      await btn("预览更改").click();
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
      const latest = await read();
      const saved = latest.data.projects[0].rootTasks[1].start;
      console.log(
        JSON.stringify({ mode, before, after, start, canUndo, saved }),
      );
      assert.equal(latest.revision, 3);
      assert.deepEqual(await keys(), []);
      results.push([start, saved, canUndo, after]);
    },
  );
}
for (const result of results) assert.deepEqual(result, results[0]);
