import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
await studio(
  (p) => {
    p.name = "项目";
    p.rootTasks = p.rootTasks.slice(0, 2);
    for (const t of p.rootTasks)
      Object.assign(t, {
        name: "开发",
        owner: "p1",
        start: "2027-01-04",
        rate: 0.5,
      });
  },
  async ({ btn, page, read }) => {
    await btn("退出沉浸排期").click();
    await page.locator('button[aria-label="排期工具"]:visible').click();
    const singles = await page
      .getByLabel("待安排任务", { exact: true })
      .locator("option")
      .allTextContents();
    await btn("查看风险", page).click();
    const modal = page.getByRole("dialog", { name: "交付风险" });
    const select = modal.locator(".riskOptions select");
    await select.waitFor();
    const options = await select.locator("option").allTextContents();
    const rows = await modal.locator(".riskRow").allInnerTexts();
    console.log({ singles, options, rows });
    await select.selectOption("b");
    await modal.locator('input[type="number"]').fill("1");
    await btn("确认顺延 1 项", modal).click();
    await modal.waitFor({ state: "hidden" });
    const result = await read();
    const dates = result.data.projects[0].rootTasks.map((t) => [t.id, t.start]);
    console.log(dates);
    assert.deepEqual(dates, [
      ["a", "2027-01-04"],
      ["b", "2027-01-05"],
    ]);
    assert.equal(options.length, 3);
    assert.notEqual(options[1], options[2]);
    assert.equal(rows.length, 2);
    assert.notEqual(rows[0], rows[1]);
    assert.equal(singles.length, 2);
    assert.notEqual(singles[0], singles[1]);
  },
);
