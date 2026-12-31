import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const failures = [];
for (const mode of ["direct", "reopen", "reload"])
  for (const value of ["2027-02-16", ""])
    await studio(
      (p) => {
        p.rootTasks[1].owner = "p0";
        p.studio = { order: [..."abcd"], fixed: [], batches: [["b"]] };
      },
      async ({ row, btn, dialog, openStudio, read, page }) => {
        await row("c").locator(".studioRank").press("ArrowDown");
        const choose = () => row("b").locator(".studioName").click();
        await choose();
        const field = dialog.getByLabel("批次起点");
        await field.fill(value);
        await btn("单项操作").click();
        await btn("清除本项日期与人选，保留依赖").click();
        if (mode !== "direct") {
          await btn("退出沉浸排期").click();
          await btn("保留并退出").click();
          await dialog.waitFor({ state: "hidden" });
          if (mode === "reload") await page.reload();
          await openStudio();
          await row("b").waitFor();
        }
        await btn("撤销").click();
        await choose();
        const after = await field.inputValue();
        const enabled = await btn("确认落位").isEnabled();
        console.log(JSON.stringify({ mode, value, after, enabled }));
        if (after !== value || enabled !== !!value)
          failures.push({ mode, value, after, enabled });
        if (enabled) {
          await btn("确认落位").click();
          await btn("预览更改").click();
          await btn("确认保存").click();
          await dialog.waitFor({ state: "hidden" });
          const latest = await read();
          assert.equal(latest.revision, 3);
          assert.equal(latest.data.projects[0].rootTasks[1].start, after);
        } else assert.equal((await read()).revision, 2);
      },
    );
assert.deepEqual(failures, []);
