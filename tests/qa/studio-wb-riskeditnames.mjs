import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
await studio(
  (p) => {
    p.name = "项目";
    const [a, b, , d] = p.rootTasks;
    for (const x of [a, b])
      Object.assign(x, {
        name: "开发",
        owner: x === a ? "p1" : "p2",
        start: "2027-01-04",
        days: 1.2,
        delivery: {
          testDays: 2,
          unit: "work",
          repair: 0.2,
          strategy: "parallel",
        },
      });
    Object.assign(d, {
      name: "验收",
      owner: "p0",
      start: "2027-01-12",
      predecessors: [
        { id: "a", lag: 0 },
        { id: "b", lag: 0 },
      ],
    });
  },
  async ({ btn, page, read }) => {
    await btn("退出沉浸排期").click();
    await page.locator('button[aria-label="排期工具"]:visible').click();
    await btn("查看风险", page).click();
    const modal = page.getByRole("dialog", { name: "交付风险" });
    const links = modal.locator(".riskLinks .editRule");
    await links.nth(1).waitFor();
    const names = await links.evaluateAll((nodes) =>
      nodes.map((n) => n.getAttribute("aria-label")),
    );
    const descriptions = await modal
      .locator(".riskLinks .relLink")
      .allInnerTexts();
    console.log({ names, descriptions });
    await links.nth(1).click();
    const editor = page.locator("dialog[open]").last();
    await editor.locator(".relFocused input[type=number]").fill("1");
    await btn("保存并返回", editor).click();
    await btn("重新计算", modal).waitFor();
    const after = await read();
    console.log(
      after.revision,
      after.data.projects[0].rootTasks[3].predecessors,
    );
    assert.equal(after.revision, 3);
    assert.deepEqual(after.data.projects[0].rootTasks[3].predecessors, [
      { id: "a", lag: 0 },
      { id: "b", lag: 1 },
    ]);
    assert.equal(names.length, 2);
    assert.notEqual(descriptions[0], descriptions[1]);
    assert.notEqual(names[0], names[1]);
  },
);
