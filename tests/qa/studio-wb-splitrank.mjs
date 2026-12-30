import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
for (const restoreA of [false, true])
  await studio(
    (p) => {
      Object.assign(p.rootTasks[0], { owner: "p2", start: "2027-01-04" });
      Object.assign(p.rootTasks[1], { owner: "p2", start: "2027-01-05" });
      p.studio = { order: [..."abcd"], batches: [["a", "b"]], fixed: [] };
    },
    async ({ read, save, row, btn, dialog, rebase, order }) => {
      const shift = async (date) => {
        await row("a").locator(".studioName").click();
        await dialog.getByLabel("批次起点").fill(date);
        await btn("整体平移").click();
      };
      await shift("2027-01-06");
      await btn("管理批次").click();
      await btn("全部拆为单项").click();
      if (restoreA) await shift("2027-01-04");
      for (const key of ["ArrowDown", "ArrowUp"])
        await row("c").locator(".studioRank").press(key);
      assert.equal((await order()).join(""), "abcd");
      const other = await read();
      other.data.projects[0].studio.order = [..."abdc"];
      await save(other.data);
      await rebase();
      if (!(await btn("预览更改").isEnabled())) {
        assert.equal((await read()).revision, other.revision + 1);
        return;
      }
      await btn("预览更改").click();
      console.log(
        restoreA,
        await dialog.locator(".studioPanelBody").innerText(),
      );
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
      const final = (await read()).data.projects[0];
      console.log(final.studio);
      assert.deepEqual(final.studio.order, [..."abdc"]);
      assert.equal(
        final.rootTasks[0].start,
        restoreA ? "2027-01-04" : "2027-01-06",
      );
      assert.equal(final.rootTasks[1].start, "2027-01-07");
    },
  );
