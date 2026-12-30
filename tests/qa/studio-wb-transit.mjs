import assert from "node:assert/strict";
import { mock } from "node:test";
import { today } from "../../src/runtime.ts";
import { studio } from "./studio-wb-fixture.mjs";

// No dependency dialog. Advance the browser and this loopback process only
// after the browser has sent the request, before the server receives it.
const day = "2026-12-30";
const before = Date.parse(day + "T23:59:50+08:00");
for (const seconds of [5, 20]) {
  mock.timers.enable({ apis: ["Date"], now: before });
  try {
    await studio(
      (project, data) => {
        project.from = "2026-12-01";
        project.rootTasks[0].owner = data.people[0].id;
      },
      async ({ page, dialog, row, btn, read }) => {
        await page.clock.setFixedTime(new Date(before));
        const original = await read();
        await row("a").locator(".studioName").click();
        await dialog.getByLabel("批次起点").fill(day);
        await btn("确认落位").click();
        await btn("预览更改").click();
        let writes = 0;
        await page.route("**/api/plan", async (route) => {
          if (route.request().postDataJSON()?.op === "save" && ++writes === 1) {
            mock.timers.setTime(before + seconds * 1000);
            await page.clock.setFixedTime(new Date(Date.now()));
          }
          await route.continue();
        });
        const reply = page.waitForResponse(
          (r) =>
            r.url().endsWith("/api/plan") &&
            r.request().postDataJSON()?.op === "save",
        );
        await btn("确认保存").click();
        const response = await reply;
        await page.locator('.studioShell[aria-busy="true"]').waitFor({
          state: "hidden",
        });
        const result = await read();
        const start = result.data.projects[0].rootTasks[0].start;
        console.log({
          seconds,
          serverDay: today(),
          status: response.status(),
          writes,
          revision: [original.revision, result.revision],
          start,
        });
        assert.equal(writes, 1);
        if (seconds === 5) {
          assert.equal(today(), day);
          assert.equal(response.ok(), true);
          assert.equal(result.revision, original.revision + 1);
          assert.equal(start, day);
        } else {
          assert.equal(today(), "2026-12-31");
          assert.equal(result.revision, original.revision, "保存到达时已跨日");
          assert.deepEqual(result.data, original.data);
          assert.equal(response.ok(), false);
          assert.equal(await dialog.isVisible(), true);
        }
      },
    );
  } finally {
    mock.timers.reset();
  }
}
