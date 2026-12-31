import assert from "node:assert/strict";
import { mock } from "node:test";
import { studio } from "./studio-wb-fixture.mjs";
const before = Date.parse("2027-01-04T23:59:40+08:00");
mock.timers.enable({ apis: ["Date"], now: before });
const same = process.env.STUDIO_LATE_CROSS !== "1";
try {
  await studio(
    (p) => {
      p.name = "项目";
      p.rootTasks = p.rootTasks.slice(0, 2);
      const [a, b] = p.rootTasks;
      Object.assign(a, { owner: "p1", start: "2027-01-04", rate: 0.5 });
      Object.assign(b, {
        owner: "p2",
        start: "2027-01-06",
        predecessors: [{ id: "a", lag: 0 }],
      });
    },
    async ({ btn, page, read, dialog }) => {
      await page.clock.setFixedTime(new Date(before));
      {
        await btn("退出沉浸排期").click();
        await dialog.waitFor({ state: "hidden" });
      }
      const orig = await read();
      const advance = async () => {
        mock.timers.setTime(before + (same ? 3000 : 23000));
        await page.clock.setFixedTime(new Date(Date.now()));
      };
      let pending;
      await page.route("**/api/plan", async (route) => {
        const data = route.request().postDataJSON();
        if (data.op === "save") {
          console.log(data.action, data.studioDay);
          if (data.revision === 2 && !pending) {
            pending = { url: route.request().url(), data };
            return route.abort("failed");
          }
        }
        return route.continue();
      });
      {
        await page.locator('button[aria-label="排期工具"]:visible').click();
        await btn("查看风险", page).click();
        const risk = page.getByRole("dialog", { name: "交付风险" });
        await risk.locator(".riskOptions select").selectOption("a");
        await risk.locator("input[type=number]").fill("1");
        await btn("确认顺延 2 项", risk).click();
      }
      await page
        .getByText(/尚未确认保存|无法确认保存结果/)
        .first()
        .waitFor();
      assert.deepEqual(await read(), orig);
      const late = await page.request.post(pending.url, {
        data: pending.data,
        headers: { origin: new URL(pending.url).origin, "x-shixu": "1" },
      });
      assert.equal(late.status(), 200);
      const v3 = await read();
      assert.equal(v3.data.projects[0].rootTasks[0].start, "2027-01-05");
      await advance();
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      const modal = page.getByRole("dialog", { name: "交付风险" });
      await page
        .getByText(/上次修改已保存|计划或日期已更新/)
        .first()
        .waitFor();
      console.log({
        late: v3.revision,
        modal: await modal.isVisible(),
        state: await modal.locator("footer").allInnerTexts(),
        undo: await btn("撤销", page).count(),
      });
      assert.equal(v3.confirmedWrite, pending.data.writeId);
      if (await modal.isVisible()) {
        await btn("重新计算", modal).click();
        console.log(await modal.locator(".riskRow").allInnerTexts());
        if (process.env.STUDIO_RETRY_LATE === "1") {
          await btn("确认顺延 2 项", modal).click();
          await modal.waitFor({ state: "hidden" });
          console.log(
            "repeated",
            (await read()).data.projects[0].rootTasks.map((t) => t.start),
          );
        }
        assert.equal((await read()).revision, 3);
        assert.fail("已确认仍要求重算");
      }
      await modal.waitFor({ state: "hidden" });
      await page.keyboard.press("Control+z");
      await page
        .getByText(/已保存.*撤销|撤销上次修改.*已保存/)
        .first()
        .waitFor({ timeout: 3500 });
      const v4 = await read();
      assert.deepEqual(v4.data, orig.data);
      assert.equal(v4.revision, 4);
    },
    "2027-01-04",
  );
} finally {
  mock.timers.reset();
}
