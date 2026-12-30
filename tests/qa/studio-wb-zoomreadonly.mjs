import { studio } from "./studio-wb-fixture.mjs";
import assert from "node:assert/strict";
// Mirror the read-only view fixture in tests/browser/studio.mjs.
for (const risk of [false, true])
  await studio(
    (p) => {
      if (risk) {
        p.rootTasks[1].start = p.rootTasks[2].start = "2027-01-04";
        p.rootTasks[2].predecessors = [{ id: "b", lag: 0 }];
      }
      p.rootTasks[0].owner = "p2";
      p.studio = { order: ["a", "b", "c", "d"], batches: [["a"]], fixed: [] };
    },
    async ({ page, openStudio, btn, dialog, row, read }) => {
      const initial = await read();
      await btn("退出沉浸排期").click();
      await page.route("**/api/plan", async (route) => {
        const response = await route.fetch(),
          json = await response.json();
        if (json.me) {
          json.me.manager = false;
          json.me.projects = [];
        }
        await route.fulfill({ response, json });
      });
      await page.reload();
      await openStudio();
      await row("a").waitFor();
      await row("a").locator(".studioName").click();
      const input = dialog.getByLabel("批次起点");
      assert.ok(await input.isDisabled());
      const before = await input.inputValue();
      await btn("全局").click();
      const interval = dialog.locator("[data-studio-zoom]").last();
      const target = await interval.getAttribute("data-studio-zoom");
      await interval.press("Enter");
      assert.equal(await input.inputValue(), before);
      const date = dialog.locator('[data-studio-day="' + target + '"]');
      await date.press("Enter");
      const after = await input.inputValue();
      await row("d").locator(".studioName").click();
      await row("a").locator(".studioName").click();
      const again = await input.inputValue();
      console.log({
        risk,
        before,
        target,
        after,
        again,
        status: await dialog.locator(".studioSummary").innerText(),
      });
      assert.ok(await btn("预览更改").isDisabled());
      assert.equal((await read()).revision, initial.revision);
      assert.deepEqual([after, again], [before, before]);
    },
  );
