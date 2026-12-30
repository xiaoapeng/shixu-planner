import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
process.env.WB_MOBILE = "1";
for (const remove of ["a", "b"])
  await studio(
    (p) => {
      const [a, b, c, d] = p.rootTasks;
      for (const t of [a, b])
        Object.assign(t, { owner: "p2", start: "2027-01-29", days: 0.5 });
      Object.assign(c, {
        owner: "p0",
        start: "2027-02-01",
        predecessors: [
          { id: "a", lag: 0 },
          { id: "b", lag: 0 },
        ],
      });
      Object.assign(d, {
        owner: "p2",
        start: "2027-03-08",
        predecessors: [{ id: "c", lag: 0 }],
      });
      p.studio = {
        order: [..."abcd"],
        batches: [["a", "b"], ["c"]],
        fixed: [],
      };
    },
    async ({ page, btn, dialog, read, openStudio }) => {
      await btn("折叠A批").tap();
      await btn("全局").tap();
      const hit = dialog
        .locator("[data-studio-edge] .hit")
        .filter({ hasText: "任务a" });
      const pt = await hit.evaluate((el) => {
        const p = el
          .getPointAtLength(el.getTotalLength() / 2)
          .matrixTransform(el.getScreenCTM());
        return { x: p.x, y: p.y };
      });
      await page.touchscreen.tap(pt.x, pt.y);
      const pairs = dialog.locator(".studioPair");
      await pairs.first().waitFor();
      assert.equal(await pairs.count(), 2);
      await pairs
        .filter({ hasText: "任务" + remove })
        .getByRole("button", { name: "解除依赖" })
        .tap();
      await btn("依赖 2").waitFor();
      await btn("撤销").tap();
      await btn("依赖 3").waitFor();
      await btn("重做").tap();
      await btn("依赖 2").waitFor();
      await btn("预览更改").tap();
      await btn("确认保存").tap();
      await dialog.waitFor({ state: "hidden" });
      await page.reload();
      await openStudio();
      await btn("全局").tap();
      const saved = (await read()).data.projects[0];
      const list = saved.rootTasks.map(
        (t) => t.predecessors?.map((e) => e.id) ?? [],
      );
      console.log({ remove, list });
      assert.deepEqual(list, [[], [], [remove === "a" ? "b" : "a"], ["c"]]);
      assert.equal(await dialog.locator("[data-studio-edge]").count(), 2);
    },
  );
