import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const id = process.env.STUDIO_PHASE_PICK === "b" ? "b" : "a";
await studio(
  (p, data) => {
    p.name = "主项目";
    for (const suffix of ["a", "b"])
      data.projects.push({
        ...p,
        id: "q" + suffix,
        name: "协作",
        from: "2027-01-04",
        to: "2027-01-07",
        phases: [
          { id: "s" + suffix, name: "开发", date: "2027-01-04", color: 1 },
        ],
        rootTasks: [],
      });
    p.rootTasks[0].phaseDeadline = { id: "s" + id, advance: 0 };
  },
  async ({ btn, page, read, dialog }) => {
    const initial = await read();
    await btn("退出沉浸排期").click();
    await dialog.waitFor({ state: "hidden" });
    await btn("特性树", page).click();
    await page.locator('[data-tree-id="a"] .childName').click();
    const editor = page.locator("dialog[open]");
    await btn("自动排期", editor).click();
    const hint = await editor
      .locator("small")
      .filter({ hasText: "默认交期取" })
      .innerText();
    console.log({ id, hint });
    await btn("依赖", editor).click();
    await btn("查看原有条件", editor).click();
    const select = editor.getByLabel("阶段截止", { exact: true });
    console.log(await select.locator("option:checked").allTextContents());
    assert.equal(await select.inputValue(), "s" + id);
    assert.deepEqual(await read(), initial);
    assert.ok(hint.includes("2027-01-07"));
    assert.ok(hint.includes("s" + id) || hint.includes("q" + id));
  },
  "2027-01-04",
);
