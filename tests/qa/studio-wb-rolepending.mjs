import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
await studio(
  (p) => {
    p.rootTasks[1].predecessors = [{ id: "a", lag: 0 }];
    p.rootTasks[1].role = "测试工程师";
  },
  async ({ row, btn, dialog }) => {
    await row("b").locator(".studioPick").click();
    const candidate = btn("分给周宁");
    await candidate.getByText("可先分人").waitFor();
    const hint = await candidate.innerText();
    assert.ok(await candidate.isEnabled());
    await candidate.click();
    await btn("预览更改").click();
    const preview = await dialog.locator(".studioPanelBody").innerText();
    console.log({ hint, preview });
    assert.match(preview, /角色不匹配/);
    assert.match(hint, /前置/);
    assert.match(hint, /角色不匹配|测试工程师/);
  },
);
