import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const failures = [];
for (const op of ["reverse", "split", "more", "dated", "changed", "free"])
  for (const value of ["2027-01-29", ""])
    await studio(
      (p, data) => {
        p.from = "2027-01-04";
        p.rootTasks.push({ ...p.rootTasks[3], id: "e", name: "任务e" });
        for (const task of p.rootTasks.slice(2)) task.owner = "p2";
        p.studio = { order: [..."abcde"], batches: [["c", "d"]], fixed: [] };
        data.projects.push({
          ...p,
          id: "q",
          name: "外部",
          studio: undefined,
          rootTasks: [
            { ...p.rootTasks[3], id: "ext", owner: "p2", start: "2027-01-28" },
          ],
        });
      },
      async ({ row, dialog, btn, read, save, rebase, order }) => {
        const field = dialog.getByLabel("批次起点");
        await row("a").locator(".studioRank").press("ArrowDown");
        await row("d").locator(".studioName").click();
        await field.fill(value);
        const remote = (await read()).data;
        remote.projects[1].rootTasks[0].start = "2027-01-29";
        const p = remote.projects[0];
        switch (op) {
          case "reverse":
            p.studio.order = [..."abdce"];
            p.studio.batches = [["d", "c"]];
            break;
          case "split":
            p.studio.batches = [["c"], ["d"]];
            break;
          case "more":
            p.studio.batches = [["c", "d", "e"]];
            break;
          case "dated":
            p.rootTasks[2].start = "2027-01-18";
            p.rootTasks[3].start = "2027-01-19";
            break;
          case "changed":
            p.rootTasks[2].owner = p.rootTasks[3].owner = "p0";
            break;
          case "free":
            p.studio.batches = [];
            break;
        }
        await save(remote);
        await rebase();
        assert.equal(
          (await order()).join(""),
          op === "reverse" ? "badce" : "bacde",
        );
        await row("d").locator(".studioName").click();
        const actual = await field.inputValue();
        const expected =
          op === "reverse" || op === "changed"
            ? value
            : op === "dated"
              ? "2027-01-18"
              : "2027-01-04";
        console.log({ op, value, expected, actual });
        if (actual !== expected) failures.push({ op, value, actual });
        if (actual && op !== "dated") await btn("确认落位").click();
        await btn("预览更改").click();
        await btn("确认保存").click();
        await dialog.waitFor({ state: "hidden" });
        const after = await read();
        assert.deepEqual(after.data.projects[1], remote.projects[1]);
        const [, , c, d] = after.data.projects[0].rootTasks;
        if (op === "reverse" && value)
          assert.deepEqual([d.start, c.start], ["2027-02-01", "2027-02-02"]);
        if (op === "dated")
          assert.deepEqual([c.start, d.start], ["2027-01-18", "2027-01-19"]);
      },
    );
assert.deepEqual(failures, []);
