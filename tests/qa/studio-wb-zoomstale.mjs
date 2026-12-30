import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const results = [];
for (const activate of [false, true])
  await studio(
    (p) => {
      p.rootTasks[0].owner = "p2";
      p.studio = { order: [..."abcd"], batches: [["a"]], fixed: [] };
    },
    async ({ page, dialog, row, btn, read, save }) => {
      const choose = () => row("a").locator(".studioName").click();
      await row("c").locator(".studioRank").press("ArrowDown");
      await choose();
      const input = dialog.getByLabel("批次起点");
      await input.fill("2027-01-28");
      await btn("全局").click();
      const data = (await read()).data;
      data.calendar["2027-02-01"] = false;
      await save(data);
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      await btn("核对新版本").waitFor();
      assert.ok(await input.isDisabled());
      const interval = dialog.locator("[data-studio-zoom]").last();
      const target = await interval.getAttribute("data-studio-zoom");
      await interval.press("Enter");
      assert.equal(await input.inputValue(), "2027-01-28");
      if (activate)
        await dialog
          .locator('[data-studio-day="' + target + '"]')
          .press("Enter");
      const disabled = await input.inputValue();
      await btn("核对新版本").click();
      await btn("重算并核对").click();
      await choose();
      const rebased = await input.inputValue();
      await btn("确认落位").click();
      await btn("预览更改").click();
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
      const latest = await read();
      const project = latest.data.projects[0];
      const saved = project.rootTasks[0].start;
      console.log({ activate, target, disabled, rebased, saved });
      assert.equal(latest.data.calendar["2027-02-01"], false);
      assert.deepEqual(project.studio.order, [..."abdc"]);
      results.push([disabled, rebased, saved]);
    },
  );
assert.deepEqual(results[0], Array(3).fill("2027-01-28"));
assert.deepEqual(results[1], results[0]);
