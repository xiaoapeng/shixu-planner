import { studio } from "./studio-wb-fixture.mjs";
import assert from "node:assert/strict";
await studio(
  (p) => {
    p.rootTasks[3].owner = "p0";
    p.features = [{ id: "f", name: "测试特性", color: 0, tasks: p.rootTasks }];
    p.rootTasks = [];
  },
  async ({ save, read, rebase, btn, dialog }) => {
    await btn("选特性").click();
    await dialog.locator(".studioFeature input").check();
    console.log(await dialog.locator(".studioPanelBody").innerText());
    await btn("选择未指派项").click();
    await btn("分给周宁").click();
    const latest = await read();
    latest.data.projects[0].features[0].tasks[1].owner = "p0";
    await save(latest.data);
    await rebase();
    if (await btn("预览更改").isEnabled()) {
      await btn("预览更改").click();
      console.log(await dialog.locator(".studioPanelBody").innerText());
      await btn("确认保存").click();
      await btn("确认保存").waitFor({ state: "hidden" });
    }
    const final = await read();
    const p = final.data.projects[0];
    console.log(
      final.revision,
      p.features[0].tasks.map((t) => t.owner),
      p.studio,
    );
    assert.equal(p.features[0].tasks[1].owner, "p0");
  },
);
