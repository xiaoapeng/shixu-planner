import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
import { schedule } from "../../src/domain/plan.ts";
const [today, start, a, b, c] = [
  "2026-12-30",
  "2026-12-31",
  "2027-01-04",
  "2027-01-05",
  "2027-01-06",
];
for (const released of [false, true])
  for (const linked of [false, true])
    await studio(
      (p, data) => {
        p.from = "2026-12-01";
        data.calendar = { "2027-01-01": false };
        Object.assign(p.rootTasks[0], { owner: "p2", days: 2.37 });
        if (linked)
          p.rootTasks[0].predecessors = [
            { id: "ext", gate: "release", lag: 0 },
          ];
        data.projects.push({
          ...p,
          id: "q",
          name: "外部已交付",
          rootTasks: [
            {
              ...p.rootTasks[1],
              id: "ext",
              owner: "p2",
              start: today,
              actual: today,
              days: 1.46,
              delivery: {
                actual: today,
                testDays: 3,
                unit: "work",
                strategy: "custom",
                repair: 0.46,
                profile: [0.17, 0, 0.29],
                ...(!released ? { freeRepair: today } : {}),
              },
            },
            { ...p.rootTasks[2], id: "ext2" },
            { ...p.rootTasks[3], id: "ext3" },
          ],
          overheads: [
            {
              id: "public",
              name: "跨年支持",
              owner: "p2",
              scope: "custom",
              mode: "rate",
              rate: 0.11,
              from: start,
              to: b,
            },
          ],
        });
      },
      async ({ read, save, rebase, btn, row, page, openStudio, dialog }) => {
        const remote = (await read()).data;
        await row("a").locator(".studioName").click();
        await dialog.getByLabel("批次起点").fill(start);
        await btn("确认落位").click();
        const delivery = remote.projects[1].rootTasks[0].delivery;
        if (released) delivery.freeRepair = today;
        else delete delivery.freeRepair;
        await save(remote);
        const initial = await read();
        await rebase();
        await row("a").locator(".studioName").click();
        await btn("预览更改").click();
        console.log(
          { released, linked },
          await dialog.locator(".studioPanelBody").innerText(),
        );
        await btn("确认保存").click();
        await dialog.waitFor({ state: "hidden" });
        await page.reload();
        await openStudio();
        await row("a").locator(".studioName").click();
        const latest = await read();
        assert.deepEqual(latest.data.projects[1], initial.data.projects[1]);
        const slots = schedule(
          latest.data.projects[0].rootTasks[0],
          latest.data.calendar,
        ).slots.map((s) => [s.day, s.load]);
        assert.deepEqual(
          slots,
          released
            ? [
                [start, 0.89],
                [a, 0.89],
                [b, 0.59],
              ]
            : [
                [start, 0.72],
                [a, 0.89],
                [b, 0.6],
                [c, 0.16],
              ],
        );
        await btn("下月").click();
        for (const [date, remaining] of [
          [a, 0],
          [b, released ? 0.3 : 0],
          [c, released ? 1 : 0.84],
        ])
          assert.equal(
            await dialog
              .locator('.studioBalance [title^="' + date + '"]')
              .getAttribute("title"),
            date + " 剩余 " + remaining + " 人日",
          );
      },
    );
