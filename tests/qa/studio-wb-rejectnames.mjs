import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const results = { skill: [], capacity: [], rank: [] };
for (const mode of Object.keys(results))
  for (const i of [0, 1])
    await studio(
      (p) => {
        const tasks = p.rootTasks;
        tasks[0].name = tasks[1].name = "开发";
        if (mode === "skill")
          tasks[i].skills = [{ name: "专项联调", level: 5 }];
        if (mode === "rank") {
          tasks[i].predecessors = [{ id: tasks[2].id, lag: 0 }];
          tasks[2].name = "验收";
          tasks[0].owner = tasks[1].owner = "p0";
          p.studio = {
            order: ["c", "a", "b", "d"],
            batches: [["a", "b"]],
            fixed: [],
          };
        }
        if (mode === "capacity") {
          // At the supported end date a refit cannot move the excess to tomorrow.
          Object.assign(tasks[i], {
            start: "2099-12-31",
            days: 0.51,
            rate: 0.51,
          });
          Object.assign(tasks[1 - i], {
            start: "2099-12-30",
            days: 0.51,
            rate: 0.51,
          });
          Object.assign(tasks[2], {
            start: "2099-12-31",
            days: 0.5,
            rate: 0.5,
            owner: "p2",
          });
        }
      },
      async ({ btn, row, read, dialog }) => {
        const initial = await read();
        let reason;
        if (mode === "rank") {
          await row("c").locator(".studioRank").press("ArrowDown");
          reason = await dialog.locator(".studioStatus").innerText();
        } else {
          await row("a").locator(".studioPick").click();
          await row("b")
            .locator(".studioPick")
            .click({ modifiers: ["Shift"] });
          const assigned = btn("分给周宁");
          await assigned.locator(".studioAssignReason").waitFor();
          assert.ok(await assigned.isDisabled());
          reason = await assigned.locator(".studioAssignReason").innerText();
        }
        console.log(mode, i, reason);
        results[mode].push(reason);
        assert.equal((await read()).revision, initial.revision);
      },
    );
for (const pair of Object.values(results)) assert.notEqual(...pair);
