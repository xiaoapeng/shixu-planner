import { studio } from "./studio-wb-fixture.mjs";
import assert from "node:assert/strict";
await studio(
  (p) => {
    p.studio = { order: ["a", "b", "c", "d"], batches: [], fixed: [] };
  },
  async ({ row, read, dialog, btn }) => {
    const before = await read();
    const a = row("a").locator(".studioRank");
    await a.press("ArrowDown");
    await a.press("ArrowUp");
    if (await btn("预览更改").isEnabled()) {
      await btn("预览更改").click();
      console.log(await dialog.locator(".studioPanelBody").innerText());
      if (await btn("确认保存").isEnabled()) {
        await btn("确认保存").click();
        await dialog
          .page()
          .locator('.studioShell[aria-busy="true"]')
          .waitFor({ state: "hidden" });
      }
    }
    const after = await read();
    assert.deepEqual(after.data, before.data);
    console.log("版本", before.revision, after.revision);
    assert.equal(after.revision, before.revision);
  },
);
