import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const results = [];
for (const activate of [false, true])
  await studio(
    (p) => {
      p.rootTasks[0].owner = "p2";
      p.studio = { order: [..."abcd"], batches: [["a"]], fixed: [] };
    },
    async ({ dialog, row, btn, read }) => {
      const choose = () => row("a").locator(".studioName").click();
      await row("c").locator(".studioRank").press("ArrowDown");
      await choose();
      const input = dialog.getByLabel("批次起点");
      await input.fill("2027-01-28");
      await btn("全局").click();
      await btn("连依赖").click();
      assert.equal(await input.count(), 0);
      const interval = dialog.locator("[data-studio-zoom]").last();
      const target = await interval.getAttribute("data-studio-zoom");
      await interval.press("Enter");

      if (activate)
        await dialog
          .locator('[data-studio-day="' + target + '"]')
          .press("Enter");
      await btn("取消连线").click();
      const after = await input.inputValue();
      await row("d").locator(".studioName").click();
      await choose();
      const again = await input.inputValue();
      await btn("确认落位").click();
      await btn("预览更改").click();
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
      const latest = await read();
      const project = latest.data.projects[0];
      const saved = project.rootTasks[0].start;
      console.log({ activate, target, after, again, saved });
      assert.deepEqual(project.studio.order, [..."abdc"]);
      results.push([after, again, saved]);
    },
  );
assert.deepEqual(results[0], Array(3).fill("2027-01-28"));
assert.deepEqual(results[1], results[0]);
