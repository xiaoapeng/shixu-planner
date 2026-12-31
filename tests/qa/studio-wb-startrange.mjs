import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const results = [];
for (const x of ["1999-12-31", "2100-01-01", "", "2027-02-03"])
  await studio(
    (p) => {
      p.rootTasks[0].owner = "p0";
      p.studio = { order: [..."abcd"], batches: [["a"]], fixed: [] };
    },
    async ({ page, btn, row, dialog, openStudio, read }) => {
      const choose = () => row("a").locator(".studioName").click(),
        field = dialog.getByLabel("批次起点");
      await row("c").locator(".studioRank").press("ArrowDown");
      await choose();
      await field.fill(x);
      const state = async () => [
        await field.inputValue(),
        await btn("确认落位").isEnabled(),
        await dialog.locator("[role=status]").allInnerTexts(),
      ];
      const before = await state();
      await btn("退出沉浸排期").click();
      await btn("保留并退出").click();
      await dialog.waitFor({ state: "hidden" });
      await page.reload();
      await openStudio();
      await choose();
      const after = await state();
      console.log({ x, before, after });
      assert.equal((await read()).revision, 2);
      results.push([x, before[1], after[1], after[0]]);
    },
  );
for (const [value, enabled, reopened, start] of results) {
  assert.equal(enabled, value === "2027-02-03");
  assert.equal(reopened, enabled, value + " 恢复草稿后落位权限发生变化");
  if (!value || enabled) assert.equal(start, value);
}
