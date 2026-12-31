import assert from "node:assert/strict";
import { mock } from "node:test";
import { studio } from "./studio-wb-fixture.mjs";
const cross = process.env.STUDIO_RISK_DAY === "1";
const before = Date.parse("2027-01-04T23:59:40+08:00");
mock.timers.enable({ apis: ["Date"], now: before });
try {
  await studio(
    (p, data) => {
      p.name = "项目";
      p.rootTasks = p.rootTasks.slice(0, 2);
      const [a, b] = p.rootTasks;
      Object.assign(a, { owner: "p1", start: "2027-01-04", rate: 0.5 });
      Object.assign(b, {
        owner: "p2",
        start: "2027-01-06",
        predecessors: [{ id: "a", lag: 0 }],
      });
      data.projects.push({
        ...p,
        id: "outside",
        name: "协作",
        rootTasks: [
          {
            ...a,
            id: "other",
            owner: "p1",
            start: "2027-01-06",
            days: 0.35,
            rate: 0.35,
          },
        ],
      });
    },
    async ({ btn, page, read, save }) => {
      await page.clock.setFixedTime(new Date(before));
      await btn("退出沉浸排期").click();
      await page.locator('button[aria-label="排期工具"]:visible').click();
      await btn("查看风险", page).click();
      const modal = page.getByRole("dialog", { name: "交付风险" });
      const select = modal.locator(".riskOptions select");
      await select.selectOption("a");
      await modal.getByRole("checkbox", { name: /顺延时避开/ }).check();
      await modal.locator("input[type=number]").fill("1");
      const confirm = modal.locator("footer button.primary");
      await btn("确认顺延 2 项", modal).waitFor();
      const rows = modal.locator(".riskRow");
      assert.match(await rows.first().innerText(), /2027-01-04 → 2027-01-05/);
      const data = (await read()).data;
      const ext = data.projects[1].rootTasks[0];
      ext.days = ext.rate = 0.65;
      if (!cross) await save(data);
      if (cross) {
        mock.timers.setTime(Date.parse("2027-01-05T00:00:03+08:00"));
        await page.clock.setFixedTime(new Date(Date.now()));
      }
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      const refresh = btn("重新计算", modal);
      await refresh.waitFor();
      assert.equal(await confirm.isEnabled(), false);
      assert.equal((await read()).revision, cross ? 2 : 3);
      await refresh.click();
      assert.match(
        await rows.first().innerText(),
        cross ? /含冻结投入/ : /人力等待 2 工作日/,
      );
      assert.equal(await confirm.isEnabled(), !cross);
      if (!cross) {
        await confirm.click();
        await modal.waitFor({ state: "hidden" });
      }
      const result = await read();
      console.log(
        result.revision,
        result.data.projects[0].rootTasks.map((t) => t.start),
      );
      assert.equal(result.revision, cross ? 2 : 4);
      assert.deepEqual(
        result.data.projects[0].rootTasks.map((t) => t.start),
        cross ? ["2027-01-04", "2027-01-06"] : ["2027-01-07", "2027-01-11"],
      );
      if (!cross) assert.deepEqual(result.data.projects[1].rootTasks[0], ext);
    },
    "2027-01-04",
  );
} finally {
  mock.timers.reset();
}
