import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
await studio(
  (p) => {
    p.rootTasks = p.rootTasks.slice(0, 2);
    const [a, b] = p.rootTasks;
    a.name = "开发";
    Object.assign(b, {
      name: "开发 · 未指派",
      owner: "p1",
      start: "2027-01-04",
    });
  },
  async ({ btn, page, read }) => {
    await btn("退出沉浸排期").click();
    await page.locator('button[aria-label="排期工具"]:visible').click();
    const select = page.getByLabel("待安排任务", { exact: true });
    await select.waitFor();
    const labels = await select.locator("option").allTextContents();
    console.log(labels);
    await select.selectOption("b");
    await btn("打开排期", page).click();
    const editor = page.locator("dialog[open]");
    await btn("投入排期", editor).click();
    const date = editor.getByLabel("开始日期（选填）");
    assert.equal(await date.inputValue(), "2027-01-04");
    await date.fill("2027-01-05");
    await btn("保存", editor).click();
    await editor.waitFor({ state: "hidden" });
    const after = await read();
    const values = after.data.projects[0].rootTasks.map((t) => [
      t.id,
      t.start,
      t.owner,
    ]);
    console.log(values);
    assert.deepEqual(values, [
      ["a", "", ""],
      ["b", "2027-01-05", "p1"],
    ]);
    assert.equal(labels.length, 2);
    assert.notEqual(labels[0], labels[1]);
  },
);
