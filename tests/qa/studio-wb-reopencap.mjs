import { mock } from "node:test";
import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
import { schedule } from "../../src/domain/plan.ts";
const later = process.env.STUDIO_LATE_REOPEN === "1";
const day = later ? "2027-01-29" : "2027-01-28",
  fri = "2027-01-29",
  sat = "2027-01-30",
  mon = "2027-02-01",
  tue = "2027-02-02",
  wed = "2027-02-03";

for (const weekend of [false, true])
  for (const linked of [false, true])
    for (const reload of [false, true]) {
      mock.timers.enable({
        apis: ["Date"],
        now: Date.parse(day + "T15:59:50Z"),
      });
      try {
        await studio(
          (p, data) => {
            p.from = day;
            Object.assign(p.rootTasks[0], { owner: "p2", days: 3.11 });
            if (linked)
              p.rootTasks[0].predecessors = [
                { id: "ext", gate: "release", lag: 0 },
              ];
            data.calendar = { [sat]: weekend };
            data.projects.push({
              ...p,
              id: "q",
              name: "外部",
              rootTasks: [
                {
                  ...p.rootTasks[1],
                  id: "ext",
                  owner: "p2",
                  start: fri,
                  days: later ? 1.04 : 1.46,
                  delivery: {
                    testDays: 3,
                    unit: "work",
                    strategy: "custom",
                    repair: 0.46,
                    profile: [0.17, 0, 0.29],
                  },
                },
              ],
              overheads: [
                {
                  id: "call",
                  name: "值班",
                  owner: "p2",
                  scope: "custom",
                  mode: "rate",
                  from: fri,
                  to: wed,
                  rate: 0.11,
                },
              ],
            });
          },
          async ({
            api,
            group,
            read,
            page,
            dialog,
            btn,
            openStudio,
            row,
            rebase,
          }) => {
            await page.clock.setFixedTime(new Date(Date.now()));
            const step = async (step) =>
              api("transition", {
                group,
                revision: (await read()).revision,
                task: "ext",
                step,
                day: later && step === "reopen" ? sat : day,
                ...(step === "reopen" || (later && step === "release")
                  ? {}
                  : { releaseUnused: true, releasePreviewDay: day }),
              });
            const slots = () =>
              row("a")
                .locator(".studioBar span[title]")
                .evaluateAll((ss) => ss.map((s) => s.title));
            await row("a").locator(".studioName").click();
            await dialog.getByLabel("批次起点").fill(fri);
            await btn("确认落位").click();
            const snapshots = [];
            for (const action of ["release", "deliver", "reopen"]) {
              if (action === "reopen" && later) {
                mock.timers.setTime(Date.parse(sat + "T00:00:10+08:00"));
                await page.clock.setFixedTime(new Date(Date.now()));
              }
              await step(action);
              if (action === "reopen" && later) {
                const refreshed = page.waitForResponse(
                  (r) =>
                    r.url().endsWith("/api/plan") &&
                    r.request().postDataJSON()?.op === "poll" &&
                    r.request().postDataJSON()?.revision === 4,
                );
                await page.evaluate(() =>
                  window.dispatchEvent(new Event("focus")),
                );
                await (await refreshed).finished();
                await btn("核对新版本").click();
                await btn("重算并核对").click();
              } else await rebase();
              await row("a").locator(".studioName").click();
              if (
                (await dialog.getByLabel("排期月份").inputValue()) === "2027-01"
              )
                await btn("下月").click();
              snapshots.push(await slots());
              if (action === "deliver" && reload) {
                await btn("退出沉浸排期").click();
                await btn("保留并退出").click();
                await page.reload();
                await openStudio();
                await row("a").waitFor();
              }
            }
            console.log({ weekend, linked, reload, snapshots });
            const before = await read();
            assert.equal(before.revision, 5);
            assert.equal(before.work.events.length, 3);
            await btn("预览更改").click();
            await btn("确认保存").click();
            await dialog.waitFor({ state: "hidden" });
            await page.reload();
            await openStudio();
            await row("a").waitFor();
            const after = await read();
            assert.equal(after.revision, 6);
            assert.deepEqual(after.data.projects[1], before.data.projects[1]);
            assert.deepEqual(after.work.events, before.work.events);
            const actual = schedule(
              after.data.projects[0].rootTasks[0],
              after.data.calendar,
            ).slots;
            if (later) {
              const loads = weekend
                ? [0.72, 0.89, 0.6, 0.89, 0.01]
                : [0.72, 0.89, 0.6, 0.9];
              assert.deepEqual(
                actual,
                [...(weekend ? [sat] : []), mon, tue, wed, "2027-02-04"].map(
                  (day, i) => ({
                    day,
                    load: loads[i],
                  }),
                ),
              );
              assert.deepEqual(
                snapshots[2],
                actual
                  .filter((s) => s.day >= mon)
                  .map((s) => s.day + " · " + s.load + " 人日"),
              );
            } else {
              assert.deepEqual(actual, [
                { day: fri, load: 0.89 },
                { day: weekend ? sat : mon, load: 0.72 },
                { day: weekend ? mon : tue, load: 0.89 },
                { day: weekend ? tue : wed, load: 0.6 },
                { day: weekend ? wed : "2027-02-04", load: 0.01 },
              ]);
              assert.deepEqual(snapshots[0], snapshots[2]);
            }
            assert.notDeepEqual(snapshots[1], snapshots[2]);
          },
          day,
        );
      } finally {
        mock.timers.reset();
      }
    }
