import { studio } from "./studio-wb-fixture.mjs";
import assert from "node:assert/strict";
await studio(
  (p) => {
    p.rootTasks[0].start = "2027-01-04";
    p.rootTasks[1].predecessors = [{ id: "a", lag: 0 }];
  },
  async ({ row, btn, dialog }) => {
    console.log(
      "前置",
      await row("a").locator(".studioBar").getAttribute("title"),
    );
    if (await btn("1 项需核对").isVisible()) {
      await btn("1 项需核对").click();
      const reason = await dialog.locator(".studioPanelBody").innerText();
      console.log(reason);
      assert.doesNotMatch(reason, /前置「任务a」日期未定/, "未排期的是后项 B");
    }
  },
);
