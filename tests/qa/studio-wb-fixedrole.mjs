import { studio } from "./studio-wb-fixture.mjs";
import assert from "node:assert/strict";
await studio(
  (p) => {
    p.rootTasks[0].role = "测试工程师";
    p.rootTasks[1].skills = [{ name: "可靠性", level: 3 }];
  },
  async ({ row, btn, dialog, page }) => {
    for (const id of ["b", "a"]) {
      await row(id).locator(".studioPick").click();
      await btn("设为固定投入").click();
      await dialog.getByLabel("固定投入负责人").selectOption("p2");
      const form = await dialog.locator(".studioForm").innerText();
      console.log(id, form);
      if (id === "b") {
        assert.ok(await btn("应用固定投入").isDisabled());
        assert.match(form, /可靠性/);
        await page.keyboard.press("Escape");
        continue;
      }
      assert.ok(await btn("应用固定投入").isEnabled());
      await btn("应用固定投入").click();
      await btn("预览更改").click();
      const result = await dialog.locator(".studioPanelBody").innerText();
      console.log(result);
      assert.match(result, /角色不匹配/);
      assert.match(form, /角色不匹配|测试工程师/);
    }
  },
);
