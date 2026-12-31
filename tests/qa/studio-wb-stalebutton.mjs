import { studio } from "./studio-wb-fixture.mjs";
import assert from "node:assert/strict";
await studio(
  (p) => {
    p.rootTasks[0].owner = "p2";
    p.studio = { order: ["a", "b", "c", "d"], batches: [["a"]], fixed: [] };
  },
  async ({ read, save, page, row, btn, dialog }) => {
    const current = await read();
    current.data.projects[0].name += "（已更新）";
    await save(current.data);
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await btn("核对新版本").waitFor();
    const check = async (name) => {
      const b = btn(name);
      if (!(await b.isVisible()) || !(await b.isEnabled())) return true;
      await b.click();
      const visible = await dialog.locator(".studioPanelBody").isVisible();
      console.log(name, "可点，打开面板", visible);
      if (visible) await page.keyboard.press("Escape");
      return visible;
    };
    const batch = await check("单项操作");
    await row("c").locator(".studioName").click();
    const single = await check("单项操作");
    assert.ok(batch && single, "不可打开面板时应置灰或隐藏入口");
  },
);
