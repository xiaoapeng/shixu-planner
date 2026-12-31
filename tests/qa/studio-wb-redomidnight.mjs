import assert from "node:assert/strict";
import { mock } from "node:test";
import { studio } from "./studio-wb-fixture.mjs";
const before = Date.parse("2027-01-04T23:59:40+08:00");
mock.timers.enable({ apis: ["Date"], now: before });
const place = process.env.STUDIO_REDO_PLACE === "1",
  same = process.env.STUDIO_RISK_SAME === "1",
  flight = process.env.STUDIO_IN_FLIGHT === "1";
try {
  await studio(
    (p) => {
      p.name = "项目";
      p.rootTasks = p.rootTasks.slice(0, 1);
      if (place) p.rootTasks[0].owner = "p2";
    },
    async ({ btn, page, read, dialog, row }) => {
      await page.clock.setFixedTime(new Date(before));
      const orig = await read();
      const checks = [];
      const advance = async () => {
        mock.timers.setTime(before + (same ? 3000 : 23000));
        await page.clock.setFixedTime(new Date(Date.now()));
      };
      await page.route("**/api/plan", async (route) => {
        const data = route.request().postDataJSON();
        if (data.op === "save") {
          console.log(data.action, data.studioDay);
          checks.push(data.studioDay);
          if (flight && data.revision === 4) await advance();
        }
        return route.continue();
      });
      if (place) {
        await row("a").locator(".studioName").click();
        await dialog.getByLabel("批次起点").fill("2027-01-04");
        await btn("确认落位").click();
        await btn("预览更改").click();
        await btn("确认保存").click();
        await dialog.waitFor({ state: "hidden" });
      } else {
        await btn("退出沉浸排期").click();
        await dialog.waitFor({ state: "hidden" });
        await page.locator('button[aria-label="排期工具"]:visible').click();
        await btn("设置自动排期", page).click();
        const modal = page.getByRole("dialog", { name: "自动排期" });
        await btn("全选执行项", modal).click();
        await btn("预览排期", modal).click();
        await btn("确认排期 1 项", modal).click();
        await modal.waitFor({ state: "hidden" });
      }
      const v3 = await read();
      assert.equal(v3.data.projects[0].rootTasks[0].start, "2027-01-04");
      await page.keyboard.press("Control+z");
      await page
        .getByText(/撤销上次修改.*已保存/)
        .first()
        .waitFor();
      const v4 = await read();
      assert.deepEqual(v4.data, orig.data);
      assert.equal(v4.revision, 4);
      const platform = await page.evaluate(() => navigator.platform);
      const key = /Mac|iP(ad|hone|od)/i.test(platform)
        ? "Meta+Shift+z"
        : /^Win/i.test(platform)
          ? "Control+y"
          : "Control+Shift+z";
      if (!flight) await advance();
      await page.keyboard.press(key);
      await page
        .getByText(
          /重做上次修改.*已保存|日期已更新|重新试排|跨日|日期变化|不能重做|无法重做|日期已变|重新计算/,
        )
        .first()
        .waitFor();
      const v = await read();
      console.log(v.revision, v.data.projects[0].rootTasks[0].start);
      assert.deepEqual(
        checks,
        same || flight
          ? ["2027-01-04", undefined, "2027-01-04"]
          : ["2027-01-04", undefined],
      );
      if (same) assert.deepEqual(v.data, v3.data);
      else {
        assert.equal(v.revision, 4);
        assert.deepEqual(v.data, v4.data);
      }
    },
    "2027-01-04",
  );
} finally {
  mock.timers.reset();
}
