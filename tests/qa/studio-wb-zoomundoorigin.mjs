import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const results = [];
for (const mode of ["baseline", "direct", "reopen", "reload"]) {
  await studio(
    (p) => {
      p.from = "2027-01-04";
      p.studio = { order: [..."abcd"], batches: [], fixed: [] };
      for (const i of [0, 2]) p.rootTasks[i].owner = "p2";
    },
    async ({ row, btn, dialog, page, read, openStudio }) => {
      const choose = (id) => row(id).locator(".studioName").click();
      const field = dialog.getByLabel("批次起点");
      await choose("b");
      await btn("下月").click();
      if (mode !== "baseline") {
        await row("a").locator(".studioPick").click();
        if (!process.env.STUDIO_ORIGIN_SINGLE)
          await row("c")
            .locator(".studioPick")
            .click({ modifiers: ["ControlOrMeta"] });
        const person = btn("分给林晓");
        await person.getByText(/预计/).waitFor();
        await person.click();
      }
      await btn("上月").click();
      if (mode === "reopen" || mode === "reload") {
        await btn("退出沉浸排期").click();
        await btn("保留并退出").click();
        await dialog.waitFor({ state: "hidden" });
        if (mode === "reload") await page.reload();
        await openStudio();
      }
      if (mode !== "baseline") {
        await btn("撤销").click();
        if (!process.env.STUDIO_ORIGIN_ONCE) {
          await btn("重做").click();
          await btn("撤销").click();
        }
      }
      await choose("b");
      await choose("c");
      const suggestedC = await field.inputValue();
      await choose("a");
      const suggestedA = await field.inputValue();
      await btn("确认落位").click();
      await btn("预览更改").click();
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
      const { data, revision } = await read();
      const [a, , c] = data.projects[0].rootTasks;
      const result = [suggestedA, suggestedC, a.start];
      console.log(
        JSON.stringify({
          mode,
          result,
          owner: a.owner,
          batches: data.projects[0].studio.batches,
        }),
      );
      assert.equal(revision, 3);
      assert.equal(a.owner, "p2");
      assert.equal(c.owner, "p2");
      assert.equal(c.start, "");
      results.push(result);
    },
  );
}
for (const result of results) assert.deepEqual(result, results[0]);
