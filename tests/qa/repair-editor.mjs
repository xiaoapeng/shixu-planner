import assert from "node:assert/strict";
import { withGroup } from "./whitebox-group.mjs";
import { sample } from "../../src/domain/sample.ts";

export async function withRepairEditor(check) {
  await withGroup(async ({ page, url, group, seed }) => {
    await seed(sample());
    await page.setViewportSize({ width: 1370, height: 914 });
    await page.goto(
      url + "/?" + new URLSearchParams({ group, project: "alpha" }),
    );
    const btn = (name, where = page) =>
      where.getByRole("button", { name, exact: true });
    const dialog = page.locator("dialog[open]");
    const fill = async (name, start) => {
      await btn("新建特性").click();
      await dialog.locator('input[maxlength="80"]').first().fill(name);
      await dialog.getByLabel("开始日期").fill(start);
    };
    async function save() {
      const saved = page.waitForResponse(
        (r) =>
          r.url().endsWith("/api/plan") &&
          r.request().postDataJSON()?.op === "save",
      );
      await btn("保存", dialog).click();
      const response = await saved;
      const result = await response.json();
      assert.equal(response.status(), 200, result.error);
      await dialog.waitFor({ state: "hidden" });
      return result.data.projects[0].rootTasks;
    }
    await fill("小数核对", "2027-01-04");
    await dialog.getByLabel("工作量（人日）").fill("10");
    await dialog.getByLabel("交付模式").selectOption("dual");
    const field = dialog.getByLabel("修复预留（人日）");
    await check({ field, btn, dialog, save, page });
  });
}
