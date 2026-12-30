import { studio } from "./studio-wb-fixture.mjs";
import assert from "node:assert/strict";
await studio(
  (p) => {
    Object.assign(p.rootTasks[0], {
      mode: "event",
      days: 0,
      start: "2027-01-09",
    });
  },
  async ({ row, dialog }) => {
    const link = row("a").locator(".studioOutside");
    const bar = row("a").locator(".studioBar");
    if (await link.isVisible()) {
      console.log(await link.innerText());
      await link.click();
    }
    const reached = await bar.isVisible();
    console.log(
      "月份",
      await dialog.getByLabel("排期月份").inputValue(),
      "可见",
      reached,
    );
    if (!reached) {
      await dialog.getByLabel("休息日").check();
      await bar.waitFor();
      console.log(await bar.getAttribute("title"));
    }
    assert.ok(reached, "点击日期应展示目标事件");
  },
);
