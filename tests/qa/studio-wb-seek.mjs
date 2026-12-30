import { studio } from "./studio-wb-fixture.mjs";
import assert from "node:assert/strict";
await studio(
  (p) => {
    p.rootTasks[0].start = "2027-02-26";
  },
  async ({ page, row, dialog }) => {
    await page.setViewportSize({ width: 740, height: 640 });
    const link = row("a").locator(".studioOutside");
    console.log(await link.innerText());
    await link.click();
    const bar = row("a").locator(".studioBar");
    await bar.waitFor();
    console.log(
      await dialog.getByLabel("排期月份").inputValue(),
      await bar.boundingBox(),
    );
    assert.ok(
      await bar.evaluate((el) => {
        const r = el.getBoundingClientRect();
        return r.left < innerWidth && r.right > 0;
      }),
      "日期跳转后目标仍在可视区域外",
    );
  },
);
