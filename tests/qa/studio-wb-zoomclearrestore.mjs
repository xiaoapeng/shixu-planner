import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const failures = [];
for (const value of ["", "2027-02-16"])
  for (const mode of ["direct", "reopen", "reload"])
    await studio(
      (p) => {
        p.rootTasks[1].owner = "p0";
        p.studio = { order: [..."abcd"], batches: [["b"]], fixed: [] };
      },
      async ({ row, btn, dialog, read, page, openStudio }) => {
        const choose = () => row("b").locator(".studioName").click();
        const field = dialog.getByLabel("批次起点");
        await choose();
        await field.fill(value);
        await row("c").locator(".studioRank").press("ArrowDown");
        if (mode !== "direct") {
          await btn("退出沉浸排期").click();
          await btn("保留并退出").click();
          await dialog.waitFor({ state: "hidden" });
          if (mode === "reload") await page.reload();
          await openStudio();
          await row("a").waitFor();
        }
        for (const action of ["initial", "撤销", "重做"]) {
          if (action !== "initial") await btn(action).click();
          await choose();
          const after = await field.inputValue(),
            enabled = await btn("确认落位").isEnabled();
          const info = { mode, value, action, after, enabled };
          console.log(JSON.stringify(info));
          if (after !== value || enabled !== !!value) failures.push(info);
        }
        assert.equal((await read()).revision, 2);
      },
    );
assert.deepEqual(failures, []);
