import { studio } from "./studio-wb-fixture.mjs";
import assert from "node:assert/strict";
import { schedule } from "../../src/domain/plan.ts";
await studio(
  (p) => {
    const [a, b] = p.rootTasks;
    a.owner = b.owner = "p2";
    Object.assign(b, { start: "2027-01-04", rate: 0.6, days: 0.6 });
    p.studio = {
      order: ["a", "b", "c", "d"],
      batches: [["a"]],
      fixed: [{ id: "b", from: b.start, to: b.start, rate: 0.6 }],
    };
  },
  async ({ row, save, read, rebase, btn, dialog }) => {
    await row("a").locator(".studioName").click();
    await dialog.getByLabel("批次起点").fill("2027-01-04");
    await btn("确认落位").click();
    const loads = () => row("a").locator(".studioBar span").allTextContents();
    console.log("初次落位", await loads());
    const latest = await read();
    latest.data.projects[0].rootTasks[0].start = "2027-01-11";
    await save(latest.data);
    await rebase();
    if (await btn("预览更改").isEnabled()) {
      console.log("重算", await loads());
      await btn("预览更改").click();
      console.log((await dialog.innerText()).split("保存前核对").at(-1));
      await btn("确认保存").click();
      await btn("确认保存").waitFor({ state: "hidden" });
      const result = await read();
      const after = result.data.projects[0].rootTasks[0];
      console.log(result.revision, after);
      assert.deepEqual(
        schedule(after, {}).slots.map((s) => s.load),
        [0.4, 0.6],
      );
    }
  },
);
