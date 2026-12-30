import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const results = [];
for (const mode of ["control", "split", "undo", "remote"])
  await studio(
    (p) => {
      p.rootTasks[0].owner = p.rootTasks[1].owner = "p2";
      p.studio = {
        order: ["a", "b", "c", "d"],
        batches: mode === "undo" ? [["a"], ["b"]] : [["a", "b"]],
        fixed: [],
      };
    },
    async ({ row, read, dialog, btn, save, rebase, order }) => {
      if (mode === "undo") {
        await row("a").locator(".studioName").click();
        await btn("管理批次").click();
        await dialog
          .getByRole("button", { name: /与相邻的 .* 批合并/ })
          .click();
      }
      if (mode !== "control") await btn("折叠A批").click();
      if (mode === "remote") {
        const newest = await read();
        newest.data.projects[0].studio.batches = [["a"], ["b"]];
        await save(newest.data);
        await rebase();
      } else if (mode === "undo") await btn("撤销").click();
      else {
        await row("a").locator(".studioName").click();
        await btn("管理批次").click();
        await btn("全部拆为单项").click();
      }
      assert.deepEqual(await order(), ["a", "b", "c", "d"]);
      const name = await row("a").locator(".studioName").innerText();
      const unfold = await btn("展开A批").count();
      await btn("连依赖").click();
      for (const id of ["a", "c"]) await row(id).locator(".studioName").click();
      const linked = await btn("依赖 1").isVisible();
      console.log({ mode, name, unfold, linked });
      results.push({ name, linked });
    },
  );
for (const { name, linked } of results) {
  assert.match(name, /任务a/);
  assert.ok(linked);
}
