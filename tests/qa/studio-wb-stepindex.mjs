import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const checks = [];
for (const cancelled of [0, 2, 4])
  await studio(
    (p) => {
      p.studio = { order: ["a", "b", "c", "d"], batches: [], fixed: [] };
    },
    async ({ row, btn, dialog, read, save, rebase }) => {
      for (let i = 0; i < cancelled; i += 2) {
        const rank = row("a").locator(".studioRank");
        await rank.press("ArrowDown");
        await rank.press("ArrowUp");
      }
      await row("c").locator(".studioPick").click();
      await btn("分给周宁").click();
      const latest = await read();
      const p = latest.data.projects[0];
      p.rootTasks[2].owner = "p0";
      p.studio.batches = [["c"]];
      await save(latest.data);
      await rebase();
      const message = await dialog.innerText();
      console.log(message.split("\n").filter((t) => t.includes("步")));
      assert.equal((await read()).revision, latest.revision + 1);
      checks.push(() =>
        assert.match(
          message,
          new RegExp("第 *" + (cancelled + 1) + " *步未完成"),
        ),
      );
    },
  );
for (const dirty of [false, true])
  await studio(
    (p) => {
      p.studio = { order: ["a", "b", "c", "d"], batches: [], fixed: [] };
    },
    async ({ row, btn, dialog, read, save, rebase }) => {
      if (dirty) {
        await row("d").locator(".studioPick").click();
        await btn("分给周宁").click();
      }
      const rank = row("c").locator(".studioRank");
      await rank.press("ArrowDown");
      await rank.press("ArrowUp");
      await btn("连依赖").click();
      for (const id of ["a", "b"]) await row(id).locator(".studioName").click();
      await btn("依赖 1").waitFor();
      const latest = await read();
      latest.data.projects[0].studio.order = ["b", "a", "c", "d"];
      await save(latest.data);
      await rebase();
      await btn("调序并连线").waitFor();
      const labels = await dialog.locator(".studioPair").allInnerTexts();
      console.log(labels);
      assert.equal(labels.length, 2);
      for (const label of labels)
        checks.push(() =>
          assert.match(label, new RegExp("第 *" + (dirty ? 4 : 3) + " *步")),
        );
      await btn("取消").click();
      assert.equal((await read()).revision, latest.revision + 1);
    },
  );
for (const check of checks) check();
