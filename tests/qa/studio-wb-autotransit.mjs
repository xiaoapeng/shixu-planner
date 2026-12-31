import { checkTransit } from "./studio-transit-fixture.mjs";
await checkTransit(
  (p) => {
    p.name = "项目";
    p.rootTasks = p.rootTasks.slice(0, 1);
  },
  async ({ page, btn }) => {
    await page.locator('button[aria-label="排期工具"]:visible').click();
    await btn("设置自动排期", page).click();
    const modal = page.getByRole("dialog", { name: "自动排期" });
    await btn("全选执行项", modal).click();
    await btn("预览排期", modal).click();
    const confirm = btn("确认排期 1 项", modal);

    return confirm;
  },
  ["2027-01-04"],
);
