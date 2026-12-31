import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const results = [];
for (const mode of ["direct", "reopen", "reload"]) {
  await studio(
    (p) => {
      p.from = "2027-01-04";
      p.rootTasks.push({ ...p.rootTasks[0], id: "e", name: "任务e" });
      Object.assign(p.rootTasks[2], { owner: "p2", start: "2027-01-04" });
      p.studio = { order: [..."abcde"], batches: [], fixed: [] };
    },
    async ({ row, dialog, btn, read, page, openStudio, save, rebase }) => {
      const choose = (id) => row(id).locator(".studioName").click();
      const input = dialog.getByLabel("批次起点");
      await row("a").locator(".studioPick").click();
      for (const id of ["b", "d", "e"])
        await row(id)
          .locator(".studioPick")
          .click({ modifiers: ["ControlOrMeta"] });
      await btn("分给林晓").click();
      await choose("b");
      await input.fill("2027-01-28");
      await btn("确认落位").click();
      await choose("b");
      await input.fill("2027-02-04");
      await btn("整体平移").click();
      await choose("e");
      const before = await input.inputValue();
      if (mode !== "direct") {
        await btn("退出沉浸排期").click();
        await btn("保留并退出").click();
        await dialog.waitFor({ state: "hidden" });
        if (mode === "reload") await page.reload();
        await openStudio();
      }
      await choose("e");
      const restored = await input.inputValue();
      await btn("撤销").click();
      await choose("e");
      const undone = await input.inputValue();
      await btn("重做").click();
      await choose("e");
      const redone = await input.inputValue();
      const remote = (await read()).data;
      remote.calendar["2027-02-01"] = false;
      await save(remote);
      await rebase();
      const recalculated = await input.inputValue();
      await btn("确认落位").click();
      await btn("预览更改").click();
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
      const latest = await read();
      const p = latest.data.projects[0];
      const dates = p.rootTasks.map((t) => t.start);
      console.log(
        JSON.stringify({
          mode,
          before,
          restored,
          undone,
          redone,
          recalculated,
          dates,
          batches: p.studio.batches,
        }),
      );
      assert.equal(latest.revision, 4);
      assert.deepEqual(p.studio.batches, [
        ["a", "b"],
        ["d", "e"],
      ]);
      results.push([before, restored, undone, redone, recalculated, ...dates]);
    },
  );
}
for (const r of results)
  assert.deepEqual(r, [
    "2027-02-01",
    "2027-02-01",
    "2027-01-05",
    "2027-02-01",
    "2027-02-02",
    "2027-02-04",
    "2027-02-05",
    "2027-01-04",
    "2027-02-02",
    "2027-02-03",
  ]);
