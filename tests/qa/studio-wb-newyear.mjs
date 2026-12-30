import assert from "node:assert/strict";
import { mock } from "node:test";
import { studio } from "./studio-wb-fixture.mjs";
import { today } from "../../src/runtime.ts";
import { schedule } from "../../src/domain/plan.ts";
const old = "2026-12-31",
  next = "2027-01-01",
  mon = "2027-01-04",
  tue = "2027-01-05",
  instant = Date.parse(old + "T23:59:50+08:00");
for (const holiday of [false, true])
  for (const assigned of [false, true]) {
    mock.timers.enable({ apis: ["Date"], now: instant });
    try {
      await studio(
        (p, data) => {
          p.from = old;
          data.calendar = holiday ? { [next]: false } : {};
          p.rootTasks[0].days = 0.95;
          if (assigned) p.rootTasks[0].owner = "p2";
          data.projects.push({
            ...p,
            id: "q",
            name: "外部",
            rootTasks: [
              {
                ...p.rootTasks[1],
                id: "ext",
                owner: "p2",
                days: 1.4,
                start: old,
                profile: [0.3, 0.6, 0.5],
              },
            ],
          });
        },
        async ({ page, dialog, btn, row, read, rebase, openStudio }) => {
          const initial = await read();
          await page.clock.setFixedTime(new Date(instant));
          if (!assigned) {
            await row("a").locator(".studioPick").click();
            await btn("分给周宁").click();
          }
          await row("a").locator(".studioName").click();
          await dialog.getByLabel("批次起点").fill(old);
          await btn("确认落位").click();
          mock.timers.setTime(instant + 20000);
          await page.clock.setFixedTime(new Date(Date.now()));
          assert.equal(today(), next);
          await rebase();
          assert.equal((await read()).revision, initial.revision);
          const enabled = await btn("预览更改").isEnabled();
          if (!enabled) console.log((await dialog.innerText()).slice(-270));
          assert.ok(enabled);
          await btn("预览更改").click();
          const preview = await dialog.locator(".studioPanelBody").innerText();
          assert.ok(preview.includes(holiday ? mon : next));
          await btn("确认保存").click();
          await dialog.waitFor({ state: "hidden" });
          await page.reload();
          await openStudio();
          await row("a").waitFor();
          const latest = await read();
          assert.equal(latest.revision, initial.revision + 1);
          assert.deepEqual(latest.data.projects[1], initial.data.projects[1]);
          const a = latest.data.projects[0].rootTasks[0],
            timeline = schedule(a, latest.data.calendar).timeline;
          console.log({ holiday, assigned, timeline });
          assert.deepEqual(timeline, [
            { day: holiday ? mon : next, load: 0.4 },
            { day: holiday ? tue : mon, load: 0.5 },
            { day: holiday ? "2027-01-06" : tue, load: 0.05 },
          ]);
        },
        old,
      );
    } finally {
      mock.timers.reset();
    }
  }
