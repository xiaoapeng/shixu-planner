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
      const statuses = [];
      for (const width of [1280, 390, 320, 568]) {
        await page.setViewportSize({
          width,
          height: width === 568 ? 320 : 844,
        });
        await row("a").locator(".studioName").click();
        assert.ok(await btn("单项操作").isDisabled());
        assert.ok(await btn("预览更改").isDisabled());
        statuses.push({
          width,
          readonly: (await dialog.innerText()).includes("只读"),
        });
      }
      console.log(risk, statuses);
      assert.equal((await read()).revision, initial.revision);
      assert.ok(statuses.every((s) => s.readonly));
    },
  );
