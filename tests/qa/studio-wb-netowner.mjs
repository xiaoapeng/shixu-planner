import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
await studio(
  (p) => {
    p.studio = {
      order: ["a", "b", "c", "d"],
      batches: [["a", "b"]],
      fixed: [],
    };
    p.rootTasks[0].owner = p.rootTasks[1].owner = "p2";
    p.rootTasks[0].start = "2027-01-04";
    p.rootTasks[1].start = "2027-01-05";
  },
  async ({ dialog, btn, row, save, read, rebase }) => {
    await row("c").locator(".studioRank").press("ArrowDown");
    await row("a").locator(".studioName").click();
    for (const d of ["2027-01-06", "2027-01-04"]) {
      await dialog.getByLabel("批次起点").fill(d);
      await btn("整体平移").click();
    }
    await row("a").locator(".studioOwner").click();
    await btn("分给林晓").click();
    await btn("预览更改").click();
    const local = await dialog.locator(".studioPanelBody").innerText();
    console.log(local);
    assert.match(local, /林晓/);
    await dialog.page().keyboard.press("Escape");
    const latest = await read();
    const tasks = latest.data.projects[0].rootTasks;
    tasks[0].start = "2027-01-11";
    tasks[1].start = "2027-01-12";
    await save(latest.data);
    await rebase();
    if (await btn("预览更改").isEnabled()) {
      await btn("预览更改").click();
      console.log("重算", await dialog.locator(".studioPanelBody").innerText());
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
    }
    const p = (await read()).data.projects[0];
    assert.deepEqual(
      p.rootTasks.map((t) => t.start),
      tasks.map((t) => t.start),
    );
  },
);
