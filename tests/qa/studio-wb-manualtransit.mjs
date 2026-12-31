import { checkTransit } from "./studio-transit-fixture.mjs";
await checkTransit(
  (p) => {
    p.rootTasks = p.rootTasks.slice(0, 1);
  },
  async ({ btn, page }) => {
    await btn("特性树", page).click();
    await page.locator('[data-tree-id="a"] .childName').click();
    const editor = page.locator("dialog[open]");
    await editor.getByLabel("开始日期（选填）").fill("2027-01-04");
    return btn("保存", editor);
  },
  ["2027-01-04"],
  { manual: true },
);
