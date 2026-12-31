import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
await studio(
  (p) => {
    p.name = "项目";
    p.rootTasks = p.rootTasks.slice(0, 2);
    p.marks = p.rootTasks.map(({ id }, color) => ({
      name: "上线",
      id: "m" + id,
      color,
      date: "2027-01-05",
    }));
    for (const t of p.rootTasks)
      Object.assign(t, {
        owner: "p1",
        start: "2027-01-04",
        rate: 0.5,
        milestoneId: "m" + t.id,
      });
  },
  async ({ btn, page, read }) => {
    await btn("退出沉浸排期").click();
    await page.locator('button[aria-label="排期工具"]:visible').click();
    await btn("查看风险", page).click();
    const modal = page.getByRole("dialog", { name: "交付风险" });
    const select = modal.locator(".riskOptions select");
    await select.waitFor();
    const warnings = [];
    for (const id of ["a", "b"]) {
      await select.selectOption(id);
      await modal.locator('input[type="number"]').fill("1");
      await btn("确认顺延 1 项", modal).waitFor();
      const warning = await modal
        .locator(".riskOverview p")
        .filter({ hasText: "需关注的里程碑" })
        .innerText();
      const row = await modal
        .locator(".riskRow p")
        .filter({ hasText: "上线" })
        .first()
        .innerText();
      console.log({ id, warning, row });
      warnings.push([warning, row]);
    }
    await btn("确认顺延 1 项", modal).click();
    await modal.waitFor({ state: "hidden" });
    const result = await read();
    const dates = result.data.projects[0].rootTasks.map((t) => [
      t.id,
      t.start,
      t.milestoneId,
    ]);
    console.log(dates);
    assert.deepEqual(dates, [
      ["a", "2027-01-04", "ma"],
      ["b", "2027-01-05", "mb"],
    ]);
    for (const i of [0, 1]) assert.notEqual(warnings[0][i], warnings[1][i]);
  },
);
