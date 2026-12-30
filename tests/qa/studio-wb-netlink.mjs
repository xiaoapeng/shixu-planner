import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
await studio(
  (p) => {
    p.studio = { order: ["a", "b", "c", "d"], batches: [], fixed: [] };
  },
  async ({ dialog, btn, row, save, read, rebase }) => {
    await row("c").locator(".studioRank").press("ArrowDown");
    await btn("连依赖").click();
    for (const id of ["a", "b"]) await row(id).locator(".studioName").click();
    await btn("依赖 1").click();
    await btn("解除依赖").click();
    await btn("预览更改").click();
    console.log("本地", await dialog.locator(".studioPanelBody").innerText());
    await dialog.page().keyboard.press("Escape");
    const latest = await read();
    latest.data.projects[0].rootTasks[1].predecessors = [{ id: "a", lag: 0 }];
    await save(latest.data);
    await rebase();
    if (await btn("预览更改").isEnabled()) {
      await btn("预览更改").click();
      console.log("重算", await dialog.locator(".studioPanelBody").innerText());
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
    }
    const p = (await read()).data.projects[0];
    console.log(p.studio, p.rootTasks[1]);
    assert.equal(
      p.rootTasks[1].predecessors?.[0]?.id,
      "a",
      "本地加线后已解除，净变化只有 C 调序，不能移除远端新增的同义依赖",
    );
  },
);
