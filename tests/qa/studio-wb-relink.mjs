import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const extra = [];
for (const mode of ["explicit", "implicit", "lag"])
  await studio(
    (p) => {
      p.studio = { order: ["a", "b", "c", "d"], batches: [], fixed: [] };
      p.rootTasks[1].predecessors = [
        {
          id: "a",
          ...(mode === "explicit" ? { type: "FS" } : {}),
          lag: mode === "lag" ? 1 : 0,
        },
      ];
    },
    async ({ dialog, btn, row, read }) => {
      const before = await read();
      await btn("依赖 1").click();
      await btn("解除依赖").click();
      await btn("连依赖").click();
      for (const id of ["a", "b"]) await row(id).locator(".studioName").click();
      const enabled = await btn("预览更改").isEnabled();
      if (enabled) {
        await btn("预览更改").click();
        console.log(mode, await dialog.locator(".studioPanelBody").innerText());
        await btn("确认保存").click();
        await dialog.waitFor({ state: "hidden" });
      }
      const after = await read();
      console.log({
        mode,
        enabled,
        before: before.revision,
        after: after.revision,
      });
      if (mode === "lag") {
        assert.equal(after.revision, before.revision + 1);
        assert.equal(
          after.data.projects[0].rootTasks[1].predecessors[0].lag,
          0,
        );
      } else if (after.revision !== before.revision) extra.push(mode);
    },
  );
assert.deepEqual(extra, [], "恢复等价的默认 FS 连线不应增加版本");
