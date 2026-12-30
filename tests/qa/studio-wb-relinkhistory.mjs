import { studio } from "./studio-wb-fixture.mjs";
import assert from "node:assert/strict";
await studio(
  (p) => {
    p.studio = { order: ["a", "b", "c", "d"], batches: [], fixed: [] };
    p.rootTasks[2].predecessors = [
      { id: "a", lag: 0, type: "FS" },
      { id: "b", lag: 0, type: "FS" },
    ];
  },
  async ({ page, btn, row, dialog, read }) => {
    const before = await read();
    await row("a").locator(".studioRank").press("ArrowDown");
    await btn("依赖 2").click();
    await dialog
      .locator(".studioPair")
      .filter({ hasText: "任务a" })
      .getByRole("button", { name: "解除依赖" })
      .click();
    await btn("连依赖").click();
    for (const id of ["a", "c"]) await row(id).locator(".studioName").click();
    await btn("预览更改").click();
    const preview = await dialog.locator(".studioPanelBody").innerText();
    console.log(preview);
    assert.match(preview, /0 个执行项有改动/);
    await btn("确认保存").click();
    await dialog.waitFor({ state: "hidden" });
    const after = await read();
    console.log(
      [before, after].map((o) => o.data.projects[0].rootTasks[2].predecessors),
    );
    await btn("排期工具", page).click();
    await btn("查看历史版本", page).click();
    const diff = page.locator(".versionDiff");
    await diff.waitFor();
    const changes = await diff.innerText();
    console.log(changes);
    assert.doesNotMatch(changes, /任务c.*前置/);
  },
);
