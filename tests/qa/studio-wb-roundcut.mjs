import { studio } from "./studio-wb-fixture.mjs";
import assert from "node:assert/strict";
for (const reload of [false, true])
  await studio(
    (p, data) => {
      p.from = "2027-01-04";
      p.rootTasks.pop();
      for (const t of p.rootTasks)
        Object.assign(t, { owner: "p2", days: 0.2, rate: 0.2 });
      p.studio = { order: [..."abc"], batches: [[..."abc"]], fixed: [] };
      data.projects.push({
        ...p,
        id: "q",
        name: "外部",
        studio: undefined,
        rootTasks: [{ ...p.rootTasks[0], id: "ext", start: p.from }],
      });
    },
    async ({
      row,
      dialog,
      btn,
      order,
      read,
      save,
      rebase,
      page,
      openStudio,
    }) => {
      const rank = row("b").locator(".studioRank");
      await rank.press("ArrowUp");
      assert.deepEqual(await order(), [..."bac"]);
      await row("b").locator(".studioName").click();
      await btn("管理批次").click();
      await btn("移出批次，保留人选和日期").click();
      await row("a").locator(".studioName").click();
      await btn("管理批次").click();
      await btn("清除整批日期与人选，保留依赖").click();
      await rank.press("ArrowDown");
      assert.deepEqual(await order(), [..."abc"]);
      if (reload) {
        await btn("退出沉浸排期").click();
        await btn("保留并退出").click();
        await page.reload();
        await openStudio();
        await row("a").waitFor();
      }
      const data = (await read()).data;
      data.projects[1].name += "改";
      await save(data);
      await rebase();
      console.log({
        reload,
        status: (await dialog.innerText())
          .split("\n")
          .filter((s) => /未完成|已按最新/.test(s)),
      });
      assert.ok(await btn("预览更改").isEnabled());
      await btn("预览更改").click();
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
      await page.reload();
      await openStudio();
      await row("a").waitFor();
      const latest = await read();
      assert.equal(latest.revision, 4);
      assert.deepEqual(latest.data.projects[1], data.projects[1]);
      assert.deepEqual(
        latest.data.projects[0].rootTasks.map((t) => t.owner),
        ["", "p2", ""],
      );
      assert.deepEqual(latest.data.projects[0].studio, {
        order: [..."abc"],
        fixed: [],
        batches: [],
      });
    },
  );
