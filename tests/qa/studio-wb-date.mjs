import { studio } from "./studio-wb-fixture.mjs";
import assert from "node:assert/strict";
await studio(
  (p) => {
    p.rootTasks[0].owner = "p2";
    p.studio = { order: ["a", "b", "c", "d"], batches: [["a"]], fixed: [] };
  },
  async ({ btn, dialog }) => {
    const date = dialog.getByLabel("批次起点");
    console.log("默认", await date.inputValue());
    await date.fill("2027-03-16");
    console.log("输入", await date.inputValue());
    await date.focus();
    await date.press("Home");
    await date.press("Backspace");
    console.log(
      "清空",
      await date.inputValue(),
      await btn("确认落位").isEnabled(),
    );
    if (await btn("确认落位").isEnabled()) {
      await btn("确认落位").click();
      await btn("预览更改").click();
      console.log(await dialog.locator(".studioDiff").allInnerTexts());
      assert.fail("清空日期后仍可落位");
    }
  },
);
