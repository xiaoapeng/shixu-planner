import { studio } from "./studio-wb-fixture.mjs";
import assert from "node:assert/strict";
await studio(
  (p) => {
    p.rootTasks[1].predecessors = [{ id: "a", lag: 0 }];
  },
  async ({ save, read, rebase, btn, dialog }) => {
    await btn("依赖 1").click();
    await btn("解除依赖").click();
    const latest = await read();
    latest.data.projects[0].rootTasks[1].predecessors = [
      { id: "a", lag: 5, type: "SS" },
    ];
    await save(latest.data);
    await rebase();
    if (await btn("预览更改").isEnabled()) {
      await btn("预览更改").click();
      const preview = await dialog.innerText();
      console.log(preview.slice(-200));
      await btn("确认保存").click();
      await btn("确认保存").waitFor({ state: "hidden" });
      const result = await read();
      console.log(result.revision, result.data.projects[0].rootTasks[1]);
      assert.match(preview, /间隔 5 个工作日/);
    }
  },
);
