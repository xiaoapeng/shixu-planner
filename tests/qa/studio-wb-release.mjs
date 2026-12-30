import { studio } from "./studio-wb-fixture.mjs";
import assert from "node:assert/strict";
await studio(
  (p) => {
    Object.assign(p.rootTasks[0], { owner: "p2", start: "2027-01-04" });
  },
  async ({ row, read, save, btn, rebase, dialog }) => {
    await row("a").locator(".studioName").click();
    await btn("单项操作").click();
    await btn("清除本项日期与人选，保留依赖").click();
    const latest = await read();
    const p = latest.data.projects[0];
    Object.assign(p.rootTasks[0], {
      owner: "p0",
      start: "2027-01-11",
      rate: 0.1,
      days: 0.5,
    });
    p.studio = {
      order: ["a", "b", "c", "d"],
      fixed: [{ id: "a", from: "2027-01-11", to: "2027-01-15", rate: 0.1 }],
      batches: [],
    };
    await save(latest.data);
    await rebase();
    if (await btn("预览更改").isEnabled()) {
      await btn("预览更改").click();
      console.log(await dialog.locator(".studioPanelBody").innerText());
      await btn("确认保存").click();
      await btn("确认保存").waitFor({ state: "hidden" });
    }
    const final = await read();
    console.log(final.revision, final.data.projects[0].rootTasks[0]);
    assert.deepEqual(final.data.projects[0].studio.fixed, p.studio.fixed);
  },
);
