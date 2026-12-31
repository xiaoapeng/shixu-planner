import assert from "node:assert/strict";
import { mock } from "node:test";
process.env.WB_ZONE ||= "America/Los_Angeles";
process.env.WB_PLAYWRIGHT ||= process.env.PLAYWRIGHT_MODULE || "playwright";
process.env.PLAYWRIGHT_MODULE = new URL(
  "./studio-zone-fixture.mjs",
  import.meta.url,
).href;
const { studio } = await import("./studio-wb-fixture.mjs");
const cross = process.env.STUDIO_RISK_SAME !== "1";
const before = Date.parse("2026-12-31T23:59:40+08:00");
mock.timers.enable({ apis: ["Date"], now: before });
try {
  await studio(
    (p, data) => {
      p.from = "2026-12-01";
      data.calendar["2027-01-01"] = false;
      data.calendar["2027-01-02"] = true;
      p.name = "项目";
      p.rootTasks = p.rootTasks.slice(0, 1);
    },
    async ({ btn, page, read }) => {
      await page.clock.setFixedTime(new Date(before));
      await btn("退出沉浸排期").click();
      await page.locator('button[aria-label="排期工具"]:visible').click();
      await btn("设置自动排期", page).click();
      const modal = page.getByRole("dialog", { name: "自动排期" });
      await btn("全选执行项", modal).click();
      await btn("预览排期", modal).click();
      const confirm = btn("确认排期 1 项", modal);
      const initial = await read();
      const browserDate = () => page.evaluate(() => new Date().toDateString());
      const day = await browserDate();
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
      assert.equal(await browserDate(), day);
      if (cross) {
        assert.equal(result.revision, initial.revision);
        assert.deepEqual(result.data, initial.data);
        assert.equal(response.status(), 409);
        await btn("重新计算", modal).click();
        await confirm.click();
        await modal.waitFor({ state: "hidden" });
        const updated = await read();
        assert.equal(updated.revision, 3);
        assert.equal(updated.data.projects[0].rootTasks[0].start, "2027-01-02");
        assert.equal(writes, 2);
        console.log(
          "retry",
          updated.revision,
          updated.data.projects[0].rootTasks[0].start,
        );
      } else {
        assert.equal(response.ok(), true);
        assert.equal(result.revision, initial.revision + 1);
        assert.deepEqual(starts, ["2026-12-31"]);
      }
    },
    "2026-12-31",
  );
} finally {
  mock.timers.reset();
}
