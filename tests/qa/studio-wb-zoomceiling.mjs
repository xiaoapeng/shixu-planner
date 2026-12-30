import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const failed = [];
await studio(
  (p) => {
    p.from = "2027-01-01";
    p.to = "2027-01-10";
    p.rootTasks.forEach((t, i) =>
      Object.assign(t, { owner: "p2", start: "2027-01-0" + [1, 5, 6, 8][i] }),
    );
  },
  async ({ row, dialog, btn, read }) => {
    const original = await read();
    const days = () =>
      dialog
        .locator("[data-studio-day]")
        .evaluateAll((es) => es.map((e) => e.dataset.studioDay));
    await btn("全局").click();
    const all = await days();
    for (const task of "abc") {
      await btn("全局").click();
      await row(task).locator(".studioName").click();
      await btn("日").click();
      const before = await days(),
        minus = btn("缩小时间轴");
      assert.ok(await minus.isEnabled());
      await minus.click();
      const after = await days(),
        blocked = await minus.isDisabled();
      console.log(JSON.stringify({ task, before, after, blocked, all }));
      if (!all.every((d) => after.includes(d))) failed.push(task);
    }
    assert.equal((await read()).revision, original.revision);
  },
  "2027-01-01",
);
assert.deepEqual(failed, []);
