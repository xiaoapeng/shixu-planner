import assert from "node:assert/strict";
import { mock } from "node:test";
import { studio } from "./studio-wb-fixture.mjs";
const before = Date.parse("2027-01-04T23:59:40+08:00");
mock.timers.enable({ apis: ["Date"], now: before });
const after = process.env.STUDIO_IN_FLIGHT === "1";
try {
  await studio(
    (p) => {
      p.rootTasks = p.rootTasks.slice(0, 2);
      const [a, b] = p.rootTasks;
      Object.assign(a, { owner: "p1", start: "2027-01-04", rate: 0.5 });
      Object.assign(b, { owner: "p2", start: "2027-01-04" });
    },
    async ({ btn, page, read }) => {
      await page.clock.setFixedTime(new Date(before));
      await btn("退出沉浸排期").click();
      await btn("特性树", page).click();
      await page.locator('[data-tree-id="b"] .childName').click();
      const editor = page.locator("dialog[open]");
      await btn("依赖", editor).click();
      await editor.getByLabel("添加前置项").selectOption("a");
      await btn("保存", editor).click();
      const panel = page.locator(".impact");
      await panel.waitFor();
      await panel.locator(".impactChoices").getByText("仅保存原修改").click();
      const nextDay = async () => {
        mock.timers.setTime(before + 23000);
        await page.clock.setFixedTime(new Date(Date.now()));
      };
      let writes = 0;
      await page.route("**/api/plan", async (route) => {
        if (route.request().postDataJSON().op === "save") {
          writes++;
          if (after) await nextDay();
        }
        return route.continue();
      });
      if (!after) await nextDay();
      await btn("保留风险并保存", page).click();
      await panel.waitFor({ state: "hidden" });
      await page.waitForFunction(
        () =>
          !document.querySelector("dialog[open]") ||
          document.body.innerText.includes("日期已更新"),
        null,
        { timeout: 5000 },
      );
      const saved = await read();
      console.log({
        after,
        writes,
        revision: saved.revision,
        message: await page.getByText(/日期已更新/).allInnerTexts(),
      });
      assert.equal(saved.revision, 3);
      assert.deepEqual(
        saved.data.projects[0].rootTasks.map((t) => t.start),
        ["2027-01-04", "2027-01-04"],
      );
      assert.equal(saved.data.projects[0].rootTasks[1].predecessors[0].id, "a");
    },
    "2027-01-04",
  );
} finally {
  mock.timers.reset();
}
