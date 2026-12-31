import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
await studio(
  (p) => {
    p.name = "项目";
    p.studio = { order: [..."abcd"], batches: [], fixed: [] };
    const [a, b, c, d] = p.rootTasks;
    p.rootTasks.forEach((t, i) =>
      Object.assign(t, { owner: "p2", start: "2027-01-0" + (4 + i) }),
    );
    a.name = "前";
    b.name = "后";
    c.name = "前（FS 完成后开始 · 间隔 0 个工作日）、项目 / 后";
    d.predecessors = [
      { id: "a", lag: 0 },
      { id: "b", lag: 0 },
    ];
  },
  async ({ btn, row, dialog, read }) => {
    const initial = await read();
    for (const count of [2, 1]) {
      await btn("依赖 " + count).click();
      await dialog
        .getByRole("button", { name: /解除依赖/ })
        .first()
        .click();
    }
    await btn("连依赖").click();
    for (const id of "cd") await row(id).locator(".studioName").click();
    if (await btn("结束连线").isVisible()) await btn("结束连线").click();
    await btn("预览更改").click();
    const text = await dialog.locator(".studioDiff").innerText();
    console.log(text);
    assert.deepEqual(await read(), initial);
    const [before, after] = text.split("前置 · ").at(-1).split(" → ");
    await btn("确认保存").click();
    await dialog.waitFor({ state: "hidden" });
    const latest = await read();
    assert.equal(latest.revision, 3);
    const changed = latest.data.projects[0].rootTasks[3].predecessors;
    console.log(changed);
    assert.deepEqual(
      changed.map((p) => p.id),
      ["c"],
    );
    assert.notEqual(before, after, "两条前置换为一条后，预览前后不能完全相同");
  },
);
