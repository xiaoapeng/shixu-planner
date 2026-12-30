import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const failed = [];
for (const order of ["abcde", "cbade", "acbde"])
  await studio(
    (p, data) => {
      p.from = "2027-01-04";
      p.rootTasks.push({ ...p.rootTasks[3], id: "e", name: "任务e" });
      data.projects.push({
        ...p,
        id: "q",
        name: "外部",
        rootTasks: [
          { ...p.rootTasks[3], id: "ext", owner: "p2", start: "2027-01-29" },
        ],
      });
      p.studio = { order: [..."abcde"], batches: [], fixed: [] };
    },
    async ({ read, dialog, row, btn, save, rebase }) => {
      await row("a").locator(".studioPick").click();
      await row("c")
        .locator(".studioPick")
        .click({ modifiers: ["Meta"] });
      await btn("分给周宁").click();
      await row("d").locator(".studioRank").press("ArrowDown");
      await row("a").locator(".studioName").click();
      await dialog.getByLabel("批次起点").fill("2027-01-29");
      const data = (await read()).data,
        p = data.projects[0];
      p.rootTasks[0].owner = p.rootTasks[2].owner = "p2";
      p.studio.order = [...order];
      p.studio.batches =
        order === "abcde"
          ? [["a"], ["c"]]
          : order === "cbade"
            ? [["c"], ["a"]]
            : [["a", "c"]];
      await save(data);
      const before = await read();
      await rebase();
      const enabled = await btn("预览更改").isEnabled();
      console.log({
        order,
        batches: before.data.projects[0].studio.batches,
        enabled,
        notice: (await dialog.innerText())
          .split("\n")
          .filter((s) => s.includes("重算"))
          .slice(0, 1),
      });
      if (enabled !== (order !== "acbde")) failed.push(order);
      if (enabled) {
        await row("a").locator(".studioName").click();
        await btn("确认落位").click();
        await btn("预览更改").click();
        await btn("确认保存").click();
        await dialog.waitFor({ state: "hidden" });
        const after = (await read()).data.projects[0];
        assert.equal(after.studio.order.join(""), order.slice(0, 3) + "ed");
        assert.equal(after.rootTasks[0].start, "2027-02-01");
        assert.equal(after.rootTasks[2].start, "");
      }
    },
  );
assert.deepEqual(failed, []);
