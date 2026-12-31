import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
for (const branch of ["match", "peer", "rate", "own"])
  await studio(
    (p) => {
      const [a, b] = p.rootTasks;
      Object.assign(a, { owner: "p2", profile: [0.15, 0.65, 0.2] });
      Object.assign(b, { owner: "p2", profile: [0.25, 0.55, 0.2] });
      p.studio = { order: [..."abcd"], batches: [["a", "b"]], fixed: [] };
    },
    async ({ row, btn, dialog, read, save, rebase }) => {
      await row("a").locator(".studioName").click();
      await btn("管理批次").click();
      await btn("改工作量").click();
      await dialog
        .getByRole("spinbutton", { name: /工作量（人日）/ })
        .fill("1.20");
      await btn("应用").click();
      await dialog.getByLabel("批次起点").fill("2027-01-29");
      await btn("确认落位").click();
      const next = (await read()).data;
      const [a, b] = next.projects[0].rootTasks;
      a.days = 1.2;
      if (branch === "peer") b.profile = [0.25, 0.35, 0.4];
      if (branch === "rate") b.rate = 0.6;
      if (branch === "own") a.profile = [0.15, 0.45, 0.4];
      await save(next);
      await rebase();
      const state = await read();
      assert.equal(state.revision, 3);
      assert.deepEqual(state.data, next);
      const warnings = await dialog
        .locator(".studioPanel.rebase [role=alert]")
        .allInnerTexts();
      console.log({ branch, warnings });
      if (branch !== "match") {
        assert.match(
          warnings.join(" "),
          branch === "own" ? /第 1 步未完成/ : /第 2 步未完成.*任务b/,
        );
        return;
      }
      assert.deepEqual(warnings, []);
      await btn("预览更改").click();
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
      const { revision, data } = await read();
      assert.equal(revision, 4);
      const p = data.projects[0];
      assert.deepEqual(p.studio.batches, [["a", "b"]]);
      assert.equal(p.rootTasks[0].days, 1.2);
      assert.equal(p.rootTasks[0].start, "2027-01-29");
      assert.ok(p.rootTasks[1].start);
    },
  );
