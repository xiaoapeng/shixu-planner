import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const mobile = process.env.WB_MOBILE === "1";
const failures = [];
await studio(
  () => {},
  async ({ page, dialog, row, btn, read }) => {
    const before = await read();
    const enter = (el) => (mobile ? el.tap() : el.click());
    for (const control of ["studioPick", "studioOwner"]) {
      for (const via of ["Escape", "Enter", "pointer"]) {
        const entry = row("c").locator("." + control);
        await enter(entry);
        const search = dialog.getByLabel("搜索负责人");
        await search.focus();
        const close = btn("关闭操作面板");
        if (via === "pointer") await enter(close);
        else if (via === "Enter") await close.press("Enter");
        else await page.keyboard.press("Escape");
        await search.waitFor({ state: "hidden" });
        const active = await entry.evaluate((e) => ({
          match: document.activeElement === e,
          control: document.activeElement.className,
          tag: document.activeElement.tagName,
        }));
        console.log(
          JSON.stringify({
            control,
            mobile,
            via,
            ...active,
            expected: control,
          }),
        );
        if (!active.match) failures.push({ control, via, active });
      }
    }
    assert.equal((await read()).revision, before.revision);
    assert.deepEqual(failures, []);
  },
);
