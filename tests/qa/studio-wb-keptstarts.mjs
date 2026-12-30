import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const failed = [];
for (const kind of ["move", "assign", "rank", "undo"])
  await studio(
    (p, data) => {
      p.from = "2027-01-04";
      p.rootTasks[2].owner = "p2";
      p.rootTasks.push({
        ...p.rootTasks[3],
        id: "e",
        name: "任务e",
        owner: "p3",
        start: "2027-01-13",
      });
      data.projects.push({
        ...p,
        id: "q",
        name: "外部",
        rootTasks: [
          { ...p.rootTasks[3], id: "ext", owner: "p0", start: "2027-01-29" },
        ],
      });
    },
    async ({ row, btn, dialog, read }) => {
      await row("c").locator(".studioName").click();
      const input = dialog.getByLabel("批次起点");
      await input.fill("2027-01-29");
      await row("c").locator(".studioPick").click();
      await row("a")
        .locator(".studioPick")
        .click({ modifiers: ["Meta"] });
      const owner = btn("分给林晓");
      await owner.getByText(/预计/).waitFor();
      await owner.click();
      await row("a").locator(".studioName").click();
      await btn("确认落位").click();
      if (kind === "move")
        await row("e").locator(".studioBar").press("ArrowRight");
      if (kind === "assign") {
        await row("d").locator(".studioPick").click();
        await btn("分给周宁").click();
      }
      if (kind === "rank" || kind === "undo") {
        await row("d").locator(".studioRank").press("ArrowDown");
        if (kind === "undo") await btn("撤销").click();
      }
      await row("c").locator(".studioName").click();
      const proposed = await input.inputValue();
      await btn("确认落位").click();
      await btn("预览更改").click();
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
      const saved = (await read()).data.projects[0].rootTasks[2].start;
      console.log({ kind, proposed, saved });
      if (proposed !== "2027-01-29" || saved !== "2027-02-01")
        failed.push(kind);
    },
  );
assert.deepEqual(failed, []);
