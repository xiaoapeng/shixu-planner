import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const other = process.env.STUDIO_PHASE_PICK === "b";
const source = other ? "b" : "c";
const open = process.env.STUDIO_UNDATED === "1";
await studio(
  (p) => {
    p.name = "主项目";
    const [a, b, c] = p.rootTasks;
    for (const t of [b, c])
      Object.assign(t, {
        name: "开发",
        start: t.id === source ? (open ? "" : "2027-01-07") : "2027-01-04",
        owner: "p1",
      });
    a.name = "验收";
    a.predecessors = [
      { id: "b", lag: 0 },
      { id: "c", lag: 0 },
    ];
  },
  async ({ btn, page, read, dialog }) => {
    const initial = await read();
    await btn("退出沉浸排期").click();
    await dialog.waitFor({ state: "hidden" });
    await btn("特性树", page).click();
    await page.locator('[data-tree-id="a"] .childName').click();
    const editor = page.locator("dialog[open]");
    await btn("自动排期", editor).click();
    const hint = await editor.locator(".autoDates [role=status]").innerText();
    console.log({ source, hint });
    assert.deepEqual(await read(), initial);
    if (!open) {
      await btn("应用日期到草稿", editor).click();
      await btn("保存", editor).click();
      await editor.waitFor({ state: "hidden" });
      const saved = await read();
      console.log(saved.revision, saved.data.projects[0].rootTasks[0].start);
      assert.equal(saved.data.projects[0].rootTasks[0].start, "2027-01-08");
    }
    assert.ok(hint.includes(source));
  },
  "2027-01-04",
);
