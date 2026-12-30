import { studio } from "./studio-wb-fixture.mjs";
import assert from "node:assert/strict";
for (const legacy of [true, false])
  await studio(
    (p) => {
      if (!legacy)
        p.studio = { order: ["a", "b", "c", "d"], batches: [], fixed: [] };
    },
    async ({ row, dialog, btn, page, read, openStudio }) => {
      const base = await read();
      await row("d").locator(".studioPick").click();
      await btn("设为固定投入").click();
      await dialog.getByLabel("固定投入负责人").selectOption("p2");
      await dialog.getByLabel("固定开始日期").fill("2027-01-04");
      await dialog.getByLabel("固定结束日期").fill("2027-01-07");
      await dialog.getByLabel("每工作日投入（人日）").fill(".33");
      await btn("应用固定投入").click();
      await row("b").locator(".studioRank").press("ArrowDown");
      await row("a").locator(".studioPick").click();
      await row("c")
        .locator(".studioPick")
        .click({ modifiers: ["Shift"] });
      await btn("分给周宁").click();
      await row("a").locator(".studioName").click();
      await dialog.getByLabel("批次起点").fill("2027-01-04");
      await btn("确认落位").click();
      await btn("预览更改").click();
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
      const saved = await read();
      assert.equal(saved.revision, base.revision + 1);
      assert.deepEqual(saved.data.projects[0].studio.batches, [["a", "c"]]);
      for (let i = 1; i <= 4; i++) {
        const undo = i % 2 === 1;
        await btn(undo ? "撤销" : "重做", page.locator(".toast")).click();
        await btn(undo ? "重做" : "撤销", page.locator(".toast")).waitFor();
        const result = await read();
        console.log({ legacy, undo, revision: result.revision });
        assert.equal(result.revision, saved.revision + i);
        assert.deepEqual(result.data, undo ? base.data : saved.data);
      }
      await openStudio();
      await row("a").waitFor();
      assert.ok(await btn("预览更改").isDisabled());
      assert.ok(await btn("撤销").isDisabled());
    },
  );
