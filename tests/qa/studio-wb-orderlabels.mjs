import { studio } from "./studio-wb-fixture.mjs";
import assert from "node:assert/strict";
const trials = [];
for (const recheck of [false, true])
  await studio(
    (p) => {
      p.rootTasks[0].name = p.rootTasks[1].name = "开发";
    },
    async ({ row, btn, dialog, save, read, rebase }) => {
      await btn("连依赖").click();
      for (const id of recheck ? ["a", "b"] : ["b", "a"])
        await row(id).locator(".studioName").click();
      if (recheck) {
        const latest = await read();
        latest.data.projects[0].studio = {
          order: ["b", "a", "c", "d"],
          batches: [],
          fixed: [],
        };
        await save(latest.data);
        await rebase();
      }
      await btn("调序并连线").waitFor();
      const labels = await dialog.locator(".studioPair").evaluateAll((els) =>
        els.map(
          (el) =>
            el.childNodes[0].textContent +
            Array.from(el.childNodes)
              .slice(1)
              .filter((n) => n.nodeType === 3)
              .map((n) => n.textContent)
              .join(""),
        ),
      );
      console.log({ recheck, labels });
      trials.push(labels);
      await btn("取消").click();
    },
  );
for (const labels of trials) {
  assert.equal(labels.length, 2);
  assert.notEqual(labels[0], labels[1], "调序确认前应能核对同路径同名执行项");
}
