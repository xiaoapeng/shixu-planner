import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
await studio(
  (p) => {
    p.studio = { order: ["a", "b", "c", "d"], batches: [], fixed: [] };
  },
  async ({ dialog, btn, row, save, read, rebase }) => {
    await row("c").locator(".studioRank").press("ArrowDown");
    await row("a").locator(".studioPick").click();
    await btn("分给周宁").click();
    await row("a").locator(".studioName").click();
    await btn("单项操作").click();
    await btn("清除本项日期与人选，保留依赖").click();
    await btn("预览更改").click();
    console.log("本地", await dialog.locator(".studioPanelBody").innerText());
    await dialog.page().keyboard.press("Escape");
    const latest = await read();
    latest.data.projects[0].rootTasks[0].owner = "p2";
    latest.data.projects[0].studio.batches = [["a"]];
    await save(latest.data);
    await rebase();
    if (await btn("预览更改").isEnabled()) {
      await btn("预览更改").click();
      console.log("重算", await dialog.locator(".studioPanelBody").innerText());
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
    }
    const p = (await read()).data.projects[0];
    console.log(p.studio, p.rootTasks[0]);
    assert.equal(p.rootTasks[0].owner, "p2");
    assert.deepEqual(p.studio.batches, []);
    assert.deepEqual(p.studio.order, [..."abdc"]);
  },
);
