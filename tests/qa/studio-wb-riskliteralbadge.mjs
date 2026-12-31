import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
await studio(
  (p) => {
    p.name = "项目";
    p.rootTasks = p.rootTasks.slice(0, 3);
    for (const t of p.rootTasks)
      Object.assign(t, {
        name: t.id === "c" ? "项目 / 开发 · 编号 a" : "开发",
        owner: "p1",
        days: 0.25,
        rate: 0.25,
        start: "2027-01-04",
      });
  },
  async ({ btn, page, read }) => {
    await btn("退出沉浸排期").click();
    await page.locator('button[aria-label="排期工具"]:visible').click();
    await btn("查看风险", page).click();
    const modal = page.getByRole("dialog", { name: "交付风险" });
    const links = modal.locator(".riskHeading button");
    await links.nth(2).waitFor();
    const labels = await links.allInnerTexts();
    console.log(labels);
    await links.nth(2).click();
    const editor = page.locator("dialog[open]");
    await btn("投入排期", editor).click();
    await editor.getByLabel("开始日期（选填）").fill("2027-01-05");
    await btn("保存", editor).click();
    await editor.waitFor({ state: "hidden" });
    const after = await read();
    const dates = after.data.projects[0].rootTasks.map((t) => t.start);
    console.log(dates);
    assert.deepEqual(dates, ["2027-01-04", "2027-01-04", "2027-01-05"]);
    assert.equal(new Set(labels).size, 3);
  },
);
