import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const initialLayout = process.env.STUDIO_CANCEL_FIRST === "1";
const results = [];
const early = process.env.STUDIO_CANCEL_EARLY === "1";
const remote = process.env.STUDIO_CANCEL_REMOTE === "1";
const undo = process.env.STUDIO_CANCEL_UNDO === "1";
for (const mode of ["direct", "reopen", "reload"])
  await studio(
    (p) => {
      p.from = "2027-01-04";
      p.studio = {
        order: [..."abcd"],
        batches: [["a"], ["b"], ["d"]],
        fixed: [],
      };
      Object.assign(p.rootTasks[0], {
        owner: "p0",
        days: 4,
        start: "2027-01-28",
      });
      Object.assign(p.rootTasks[1], { owner: "p0", start: "2027-01-04" });
      if (initialLayout) delete p.studio;
      else if (process.env.STUDIO_CANCEL_FIRST === "empty")
        p.studio.batches = [];
      p.rootTasks[3].owner = "p2";
    },
    async ({ row, dialog, btn, page, openStudio, read, save, rebase }) => {
      const choose = (id) => row(id).locator(".studioName").click();
      const field = dialog.getByLabel("批次起点");
      await btn("全局").click();
      const swap = () => row("c").locator(".studioRank").press("ArrowDown");
      if (early) await swap();
      for (const start of ["2027-02-08", "2027-01-28"]) {
        await choose("a");
        await field.fill(start);
        await btn("整体平移").click();
      }
      const netZero = await btn("预览更改").isDisabled();
      if (undo) {
        await btn("撤销").click();
        await choose("d");
        const previous = await field.inputValue();
        await btn("重做").click();
        await choose("d");
        console.log({ previous, redone: await field.inputValue() });
      }
      if (!early) await swap();
      await choose("d");
      const before = await field.inputValue();
      if (mode !== "direct") {
        await btn("退出沉浸排期").click();
        await btn("保留并退出").click();
        await dialog.waitFor({ state: "hidden" });
        if (mode === "reload") await page.reload();
        await openStudio();
      }
      await choose("d");
      if (remote) {
        const data = (await read()).data;
        data.projects[0].name += "改名";
        await save(data);
        await rebase();
      }
      const after = await field.inputValue();
      await btn("确认落位").click();
      await btn("预览更改").click();
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
      const latest = await read();
      const saved = latest.data.projects[0].rootTasks.map((t) => t.start);
      console.log(JSON.stringify({ mode, netZero, before, after, saved }));
      assert.equal(netZero, !early);
      assert.equal(latest.revision, remote ? 4 : 3);
      assert.deepEqual(latest.data.projects[0].studio.order, [..."abdc"]);
      assert.equal(saved[0], "2027-01-28");
      results.push([after, saved[3]]);
    },
  );
for (const result of results) assert.deepEqual(result, results[0]);
if (!early)
  for (const result of results)
    assert.deepEqual(result, ["2027-01-05", "2027-01-05"]);
