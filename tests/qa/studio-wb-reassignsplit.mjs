import { studio } from "./studio-wb-fixture.mjs";
import assert from "node:assert/strict";
await studio(
  (p) => {
    p.rootTasks[0].owner = p.rootTasks[1].owner = "p0";
    p.studio = {
      order: ["a", "b", "c", "d"],
      fixed: [],
      batches: [["a", "b"]],
    };
  },
  async ({ btn, dialog, row, read, save, rebase }) => {
    await row("a").locator(".studioName").click();
    await btn("管理批次").click();
    await btn("更改负责人").click();
    await btn("分给周宁").click();
    const latest = await read();
    latest.data.projects[0].studio.batches = [["a"], ["b"]];
    await save(latest.data);
    await rebase();
    console.log((await dialog.innerText()).slice(-180));
    if (await btn("预览更改").isEnabled()) {
      await btn("预览更改").click();
      console.log(await dialog.locator(".studioPanelBody").innerText());
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
    }
    const p = (await read()).data.projects[0];
    console.log(
      p.studio,
      p.rootTasks.map((t) => t.owner),
    );
    assert.deepEqual(
      p.studio.batches,
      [["a"], ["b"]],
      "改派重算不应自动重合另一端已拆开的批次",
    );
  },
);
