import assert from "node:assert/strict";
import { mock } from "node:test";
import { studio } from "./studio-wb-fixture.mjs";

const before = Date.parse("2027-01-04T23:59:40+08:00");
mock.timers.enable({ apis: ["Date"], now: before });
try {
  await studio(
    (p) => {
      p.name = "项目";
      p.rootTasks = p.rootTasks.slice(0, 2);
    },
    async ({ btn, page, read, save }) => {
      await page.clock.setFixedTime(new Date(before));
      await btn("退出沉浸排期").click();
      await page.locator('button[aria-label="排期工具"]:visible').click();
      await btn("设置自动排期", page).click();
      const modal = page.getByRole("dialog", { name: "自动排期" });
      await btn("全选执行项", modal).click();
      await btn("预览排期", modal).click();
      const confirm = btn("确认排期 2 项", modal);
      const initial = await read();
      let writes = 0;
      await page.route("**/api/plan", async (route) => {
        const payload = route.request().postDataJSON();
        if (payload?.op === "save" && ++writes === 1) {
          console.log(payload.action, payload.studioDay);
          const external = structuredClone(initial.data);
          external.projects[0].rootTasks[0].start = "2027-01-08";
          await save(external);
          mock.timers.setTime(before + 23000);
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
        status: response.status(),
        writes,
        revision: result.revision,
        starts,
      });
      assert.equal(writes, 1);
      assert.equal(response.status(), 409);
      assert.equal(result.revision, 3);
      assert.deepEqual(starts, ["2027-01-08", ""]);
      await btn("重新计算", modal).click();
      await modal.getByText(/部分执行项或成员已不可选/).waitFor();
      await btn("预览排期", modal).click();
      assert.equal(await modal.locator('[data-auto-task="a"]').count(), 0);
      await btn("确认排期 1 项", modal).click();
      await modal.waitFor({ state: "hidden" });
      const updated = await read();
      const dates = updated.data.projects[0].rootTasks.map((t) => t.start);
      console.log("after", updated.revision, dates, writes);
      assert.deepEqual(dates, ["2027-01-08", "2027-01-05"]);
      assert.equal(updated.revision, 4);
      assert.equal(writes, 2);
    },
    "2027-01-04",
  );
} finally {
  mock.timers.reset();
}
