import assert from "node:assert/strict";
import { mock } from "node:test";
import { studio } from "./studio-wb-fixture.mjs";

// Only advance this loopback process and its browser after the request
// leaves the UI, before it reaches the real save handler.
export async function checkTransit(
  setup,
  prepare,
  expected,
  { manual = false } = {},
) {
  const cross = process.env.STUDIO_RISK_SAME !== "1";
  const before = Date.parse("2027-01-04T23:59:40+08:00");
  mock.timers.enable({ apis: ["Date"], now: before });
  try {
    await studio(
      setup,
      async ({ page, btn, read }) => {
        await page.clock.setFixedTime(new Date(before));
        await btn("退出沉浸排期").click();
        const confirm = await prepare({ page, btn });
        const initial = await read();
        let writes = 0;
        await page.route("**/api/plan", async (route) => {
          const payload = route.request().postDataJSON();
          if (payload?.op === "save" && ++writes === 1) {
            console.log(payload.action, payload.studioDay);
            mock.timers.setTime(before + (cross ? 23000 : 3000));
            await page.clock.setFixedTime(new Date(Date.now()));
          }
          await route.continue();
        });
        const reply = page.waitForResponse(
          (r) =>
            r.url().endsWith("/api/plan") &&
            r.request().postDataJSON()?.op === "save",
        );
        await confirm.click();
        const response = await reply;
        await response.finished();
        const result = await read();
        const starts = result.data.projects[0].rootTasks.map((t) => t.start);
        console.log({
          cross,
          status: response.status(),
          writes,
          revision: result.revision,
          starts,
        });
        assert.equal(writes, 1);
        if (cross && !manual) {
          assert.equal(result.revision, initial.revision);
          assert.deepEqual(result.data, initial.data);
          assert.equal(response.status(), 409);
        } else {
          assert.equal(response.ok(), true);
          assert.equal(result.revision, initial.revision + 1);
          assert.deepEqual(starts, expected);
        }
      },
      "2027-01-04",
    );
  } finally {
    mock.timers.reset();
  }
}
