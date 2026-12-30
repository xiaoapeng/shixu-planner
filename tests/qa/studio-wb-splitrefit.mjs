import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
for (const restoreA of [false, true])
  await studio(
    (p) => {
      Object.assign(p.rootTasks[0], { owner: "p2", start: "2027-01-04" });
      Object.assign(p.rootTasks[1], { owner: "p2", start: "2027-01-05" });
      Object.assign(p.rootTasks[2], { owner: "p0", start: "2027-01-04" });
      p.studio = {
        order: [..."abcd"],
        batches: [["a", "b"], ["c"]],
        fixed: [],
      };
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
      for (const date of ["2027-01-08", "2027-01-04"]) {
        await row("c").locator(".studioName").click();
        await dialog.getByLabel("批次起点").fill(date);
        await btn("按余量重排").click();
      }
      await btn("预览更改").click();
      const local = await dialog.locator(".studioPanelBody").innerText();
      assert.doesNotMatch(local, /每日投入已调整/);
      await dialog.page().keyboard.press("Escape");
      assert.equal((await order()).join(""), "abcd");
      const other = await read();
      other.data.people[0].windows = [
        { from: "2027-01-04", to: "2027-01-04", rate: 0.25 },
      ];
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
      console.log(final.rootTasks[2]);
      assert.deepEqual(final.rootTasks[2], other.data.projects[0].rootTasks[2]);
      assert.equal(
        final.rootTasks[0].start,
        restoreA ? "2027-01-04" : "2027-01-06",
      );
      assert.equal(final.rootTasks[1].start, "2027-01-07");
    },
  );
