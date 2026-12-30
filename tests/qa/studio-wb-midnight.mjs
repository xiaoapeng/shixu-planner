import assert from "node:assert/strict";
import { mock } from "node:test";
import { today } from "../../src/runtime.ts";
import { studio } from "./studio-wb-fixture.mjs";

// The loopback server shares this process. Only mock Date here, leaving
// network timers and the rest of the machine untouched.
const day = "2026-12-30";
const beforeMidnight = Date.parse(day + "T23:59:50+08:00");
const failures = [];
for (const [fixed, shift, cross] of [
  [false, true, false],
  [true, false, false],
  [false, true, true],
  [false, false, true],
  [true, false, true],
]) {
  mock.timers.enable({ apis: ["Date"], now: beforeMidnight });
  try {
    await studio(
      (project, data) => {
        project.from = "2026-12-01";
        const [a, b] = project.rootTasks;
        a.owner = data.people[0].id;
        b.start = day;
        b.predecessors = [{ id: a.id, lag: 0 }];
        if (fixed) {
          b.owner = data.people[1].id;
          project.studio = {
            order: project.rootTasks.map((t) => t.id),
            batches: [],
            fixed: [{ id: b.id, from: day, to: day, rate: 1 }],
          };
        }
      },
      async ({ btn, row, page, dialog, read }) => {
        await page.clock.setFixedTime(new Date(beforeMidnight));
        assert.equal(today(), day);
        const original = await read();
        await row("a").locator(".studioName").click();
        await dialog.getByLabel("批次起点").fill(day);
        await btn("确认落位").click();
        await btn("预览更改").click();
        await btn("确认保存").click();
        const impact = page.locator(".impact");
        await impact.waitFor();
        if (fixed) {
          assert.match(await impact.innerText(), /固定投入/);
          assert.equal(await btn("保存并顺延 1 项", page).count(), 0);
        } else if (!shift) {
          await impact.getByText("仅保存原修改", { exact: true }).click();
        }
        if (cross) {
          mock.timers.setTime(beforeMidnight + 20000);
          await page.clock.setFixedTime(new Date(Date.now()));
          await page.evaluate(() => window.dispatchEvent(new Event("focus")));
          assert.equal(today(), "2026-12-31");
        }
        const save = btn(shift ? "保存并顺延 1 项" : "保留风险并保存", page);
        if ((await save.isVisible()) && (await save.isEnabled())) {
          await save.click();
          await impact.waitFor({ state: "hidden" });
          await page.locator('.studioShell[aria-busy="true"]').waitFor({
            state: "hidden",
          });
        }
        const result = await read();
        const {
          rootTasks: [a, b],
          studio: layout,
        } = result.data.projects[0];
        const observation = {
          fixed,
          shift,
          cross,
          serverDay: today(),
          revision: [original.revision, result.revision],
          start: [a.start, b.start],
        };
        console.log(observation);
        if (fixed)
          assert.deepEqual(
            layout.fixed,
            original.data.projects[0].studio.fixed,
          );
        assert.equal(b.start, shift && !cross ? "2026-12-31" : day);
        if (cross) {
          if (result.revision !== original.revision || a.start)
            failures.push(observation);
          else assert.deepEqual(result.data, original.data);
        } else {
          assert.equal(result.revision, original.revision + 1);
          assert.equal(a.start, day);
        }
      },
    );
  } finally {
    mock.timers.reset();
  }
}
assert.deepEqual(failures, [], "跨日后应保留草稿，不可写入历史投入");
