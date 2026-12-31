import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
for (const layout of ["legacy", "current", "new"])
  await studio(
    (p) => {
      Object.assign(p.rootTasks[0], {
        owner: "p2",
        start: "2027-01-29",
        profile: [0.15, 0.65, 0.2],
      });
      if (layout !== "new")
        p.studio = {
          order: [..."abcd"],
          batches: layout === "legacy" ? [["a"]] : [],
          fixed: [],
        };
    },
    async ({ row, btn, dialog, read, page, openStudio }) => {
      const change = async (days) => {
        await row("a").locator(".studioName").click();
        await btn("单项操作").click();
        await btn("改工作量").click();
        await dialog
          .getByRole("spinbutton", { name: /工作量（人日）/ })
          .fill(String(days));
        await btn("应用").click();
      };
      const check = async (enabled) => {
        assert.equal(await btn("预览更改").isEnabled(), enabled, layout);
        assert.equal((await read()).revision, 2);
      };
      await change(2);
      await check(true);
      await change(1);
      await check(false);
      await btn("撤销").click();
      await check(true);
      await btn("重做").click();
      await check(false);
      await change(0.15);
      await change(1);
      await check(true);
      await btn("退出沉浸排期").click();
      await btn("保留并退出").click();
      await dialog.waitFor({ state: "hidden" });
      await page.reload();
      await openStudio();
      await dialog.getByText(/已恢复本标签页的试排草稿/).waitFor();
      await check(true);
      await btn("撤销").click();
      await check(true);
      await btn("撤销").click();
      await check(false);
      await btn("重做").click();
      await btn("重做").click();
      await check(true);
      await btn("预览更改").click();
      assert.match(
        await dialog.locator(".studioDiff").innerText(),
        /每日投入已调整/,
      );
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
      const { revision, data } = await read();
      assert.equal(revision, 3);
      const p = data.projects[0];
      assert.deepEqual(p.studio.batches, []);
      assert.equal(p.rootTasks[0].days, 1);
      assert.deepEqual(p.rootTasks[0].profile, [0.15]);
      console.log({ layout, revision });
    },
  );
