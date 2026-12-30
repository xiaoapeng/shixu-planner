import { studio } from "./studio-wb-fixture.mjs";
import assert from "node:assert/strict";
await studio(
  (p) => {
    p.rootTasks.forEach((t) => (t.owner = "p2"));
    p.rootTasks[3].start = "2027-03-15";
    p.studio = {
      order: ["a", "b", "c", "d"],
      batches: [["a"], ["d"]],
      fixed: [],
    };
  },
  async ({ row, btn, dialog }) => {
    const handle = row("a").locator(".studioHandle");
    const shift = async () => {
      await handle.press("ArrowRight");
      await btn("预览更改").click();
      const diff = await dialog.locator(".studioDiff").allInnerTexts();
      return diff;
    };
    await handle.click();
    const direct = await shift();
    console.log("直接", direct);
    await dialog.page().keyboard.press("Escape");
    await btn("撤销").click();
    await row("d").locator(".studioName").click();
    const indirect = await shift();
    console.log("选过D", indirect);
    assert.deepEqual(indirect, direct);
  },
);
