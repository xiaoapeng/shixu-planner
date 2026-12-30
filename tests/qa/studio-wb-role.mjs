import { studio } from "./studio-wb-fixture.mjs";
import assert from "node:assert/strict";
await studio(
  (p) => {
    p.rootTasks[0].role = "测试工程师";
    p.rootTasks[1].skills = [{ name: "可靠性", level: 3 }];
  },
  async ({ row, btn, dialog, page }) => {
    const candidate = btn("分给周宁");
    await row("b").locator(".studioPick").click();
    await candidate.getByText("无法分配").waitFor();
    assert.ok(await candidate.isDisabled());
    console.log(await candidate.innerText());
    await page.keyboard.press("Escape");
    await row("a").locator(".studioPick").click();
    await candidate.getByText(/预计 .*完成/).waitFor();
    const preview = await candidate.innerText();
    await candidate.click();
    const action = await dialog.locator(".studioStatus").innerText();
    await btn("预览更改").click();
    const summary = await dialog.locator(".studioPanelBody").innerText();
    console.log({ preview, action, summary });
    assert.match([preview, action, summary].join(" "), /测试工程师|角色不匹配/);
  },
);
