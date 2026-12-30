import { studio } from "./studio-wb-fixture.mjs";
import assert from "node:assert/strict";
for (const remote of [false, true])
  await studio(
    (p) => {
      const [a, b] = p.rootTasks;
      a.owner = b.owner = "p2";
      a.start = "2027-01-04";
      b.start = "2027-01-05";
      p.studio = {
        order: ["a", "b", "c", "d"],
        batches: [["a", "b"]],
        fixed: [],
      };
    },
    async ({ btn, row, dialog, read, save, rebase, page }) => {
      for (const date of ["2027-01-06", "2027-01-04"]) {
        await row("a").locator(".studioName").click();
        await dialog.getByLabel("批次起点").fill(date);
        await btn("整体平移").click();
        if (date === "2027-01-06") {
          await btn("管理批次").click();
          await btn("全部拆为单项").click();
        }
      }
      await btn("预览更改").click();
      const local = await dialog.locator(".studioPanelBody").innerText();
      console.log({ remote, local });
      assert.match(local, /1 个执行项有改动/);
      assert.match(local, /2027-01-07/);
      await page.keyboard.press("Escape");
      const latest = await read(),
        p = latest.data.projects[0];
      if (remote) p.rootTasks[0].start = "2027-01-11";
      else p.name += "新版本";
      await save(latest.data);
      await rebase();
      if (!(await btn("预览更改").isEnabled())) {
        assert.ok(remote);
        assert.deepEqual(
          (await read()).data.projects[0].rootTasks,
          p.rootTasks,
        );
        return;
      }
      await btn("预览更改").click();
      console.log(await dialog.locator(".studioPanelBody").innerText());
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
      const after = (await read()).data.projects[0];
      console.log(after.rootTasks.map((t) => t.start));
      assert.deepEqual(
        after.rootTasks.slice(0, 2).map((t) => t.start),
        [p.rootTasks[0].start, "2027-01-07"],
      );
      assert.deepEqual(after.studio.batches, [["a"], ["b"]]);
    },
  );
