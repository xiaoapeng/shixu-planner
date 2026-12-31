import assert from "node:assert/strict";
import { checkTransit } from "./studio-transit-fixture.mjs";
await checkTransit(
  (p, data) => {
    p.name = "项目";
    p.rootTasks = p.rootTasks.slice(0, 2);
    const [a, b] = p.rootTasks;
    Object.assign(a, { owner: "p1", start: "2027-01-04", rate: 0.5 });
    Object.assign(b, {
      owner: "p2",
      start: "2027-01-06",
      predecessors: [{ id: "a", lag: 0 }],
    });
    data.projects.push({
      ...p,
      id: "outside",
      name: "协作",
      rootTasks: [
        {
          ...a,
          id: "other",
          owner: "p1",
          start: "2027-01-06",
          days: 0.35,
          rate: 0.35,
        },
      ],
    });
  },
  async ({ page, btn }) => {
    await page.locator('button[aria-label="排期工具"]:visible').click();
    await btn("查看风险", page).click();
    const modal = page.getByRole("dialog", { name: "交付风险" });
    const select = modal.locator(".riskOptions select");
    await select.selectOption("a");
    await modal.getByRole("checkbox", { name: /顺延时避开/ }).check();
    await modal.locator("input[type=number]").fill("1");
    const confirm = modal.locator("footer button.primary");
    await btn("确认顺延 2 项", modal).waitFor();
    const rows = modal.locator(".riskRow");
    assert.match(await rows.first().innerText(), /2027-01-04 → 2027-01-05/);

    return confirm;
  },
  ["2027-01-05", "2027-01-07"],
);
