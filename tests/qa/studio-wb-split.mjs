import { studio } from "./studio-wb-fixture.mjs";
import assert from "node:assert/strict";
await studio(
  (p) => {
    p.rootTasks.forEach((t) => (t.owner = "p2"));
    p.studio = {
      order: ["a", "b", "c", "d"],
      batches: [
        ["a", "b"],
        ["c", "d"],
      ],
      fixed: [],
    };
  },
  async ({ row, save, read, rebase, btn, dialog }) => {
    await row("a").locator(".studioName").click();
    await btn("管理批次").click();
    await btn("全部拆为单项").click();
    const latest = await read();
    latest.data.projects[0].studio.batches = [["a", "b", "c", "d"]];
    await save(latest.data);
    await rebase();
    if (await btn("预览更改").isEnabled()) {
      await btn("预览更改").click();
      console.log((await dialog.innerText()).slice(-450));
      await btn("确认保存").click();
      await btn("确认保存").waitFor({ state: "hidden" });
    }
    const result = await read();
    console.log(result.revision, result.data.projects[0].studio);
    assert.ok(
      result.data.projects[0].studio.batches.some(
        (b) => b.includes("c") && b.includes("d"),
      ),
    );
  },
);
