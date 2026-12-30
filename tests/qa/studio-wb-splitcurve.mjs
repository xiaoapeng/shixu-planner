import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
import { moveStudio } from "../../src/domain/studioCapacity.ts";
for (const extra of [false, true])
  await studio(
    (p, data) => {
      const a = p.rootTasks[0];
      Object.assign(a, { owner: "p2", start: "2027-01-08" });
      Object.assign(p.rootTasks[1], { owner: "p2", start: "2027-01-11" });
      p.studio = {
        order: ["a", "b", "c", "d"],
        batches: [["a", "b"]],
        fixed: [],
      };
      data.people[2].windows = [
        { from: "2027-01-04", to: "2027-01-04", rate: 0.35 },
      ];
      Object.assign(
        p,
        moveStudio(data, p.id, ["a", "b"], "2027-01-04", "2026-12-30", true)
          .projects[0],
      );
    },
    async ({ row, btn, dialog, read, save, rebase }) => {
      const initial = await read();
      const a = initial.data.projects[0].rootTasks[0];
      console.log(a);
      assert.ok(a.profile?.length);

      for (const d of ["2027-01-08", "2027-01-04"]) {
        await row("a").locator(".studioName").click();
        await dialog.getByLabel("批次起点").fill(d);
        await btn("按余量重排").click();
        if (d === "2027-01-08") {
          await btn("管理批次").click();
          await btn("全部拆为单项").click();
        }
      }
      await btn("预览更改").click();
      const local = await dialog.locator(".studioPanelBody").innerText();
      console.log(local);
      assert.match(local, /1 个执行项有改动/);
      await dialog.page().keyboard.press("Escape");
      if (extra) a.profile = [0.15, 0.65];
      else initial.data.projects[0].name += "更新";
      await save(initial.data);
      await rebase();
      if (!(await btn("预览更改").isEnabled())) {
        assert.ok(extra);
        assert.equal((await read()).revision, initial.revision + 1);
        return;
      }
      {
        await btn("预览更改").click();
        console.log(await dialog.locator(".studioPanelBody").innerText());
        await btn("确认保存").click();
        await dialog.waitFor({ state: "hidden" });
      }
      const final = await read();
      console.log({
        extra,
        order: final.data.projects[0].studio.order,
        restored: final.data.projects[0].rootTasks[0].profile,
      });
      assert.deepEqual(final.data.projects[0].rootTasks[0], a);
      assert.equal(final.data.projects[0].rootTasks[1].start, "2027-01-11");
      assert.equal(final.revision, initial.revision + 2);
    },
  );
