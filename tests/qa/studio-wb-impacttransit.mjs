import { checkTransit } from "./studio-transit-fixture.mjs";
await checkTransit(
  (p) => {
    p.name = "项目";
    p.rootTasks = p.rootTasks.slice(0, 2);
    const [a, b] = p.rootTasks;
    Object.assign(a, { owner: "p1", start: "2027-01-04", rate: 0.5 });
    Object.assign(b, { owner: "p2", start: "2027-01-04" });
  },
  async ({ page, btn }) => {
    await btn("特性树", page).click();
    await page.locator('[data-tree-id="b"] .childName').click();
    const editor = page.locator("dialog[open]");
    await btn("依赖", editor).click();
    await editor.getByLabel("添加前置项").selectOption("a");
    await btn("保存", editor).click();
    const impact = page.locator(".impact");
    await impact.waitFor();
    await impact.getByText("同时顺延", { exact: false }).first().click();
    const confirm = btn("保存并顺延 1 项", page);

    return confirm;
  },
  ["2027-01-04", "2027-01-06"],
);
