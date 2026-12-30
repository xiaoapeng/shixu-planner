import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
import { schedule } from "../../src/domain/plan.ts";
const mon = "2027-01-04",
  tue = "2027-01-05";
for (const rate of [0.06, 0.07, 0.63])
  for (const before of [true, false])
    await studio(
      (p, data) => {
        p.from = mon;
        for (const task of p.rootTasks.slice(0, 2))
          Object.assign(task, {
            start: tue,
            owner: "p2",
            rate: 0.47,
            days: 0.47,
          });
        p.studio = { order: [..."abcd"], fixed: [], batches: [["a", "b"]] };
        data.projects.push({
          ...p,
          id: "q",
          name: "外部",
          studio: undefined,
          rootTasks: [
            {
              ...p.rootTasks[2],
              id: "ext",
              owner: "p2",
              start: mon,
              days: before ? rate : 0.63,
              rate: before ? rate : 0.63,
            },
          ],
        });
      },
      async ({ row, page, dialog, btn, read, save, rebase, openStudio }) => {
        await row("a").locator(".studioName").click();
        await dialog.getByLabel("批次起点").fill(mon);
        await btn("按余量重排").click();
        if (!before) {
          const data = (await read()).data,
            q = data.projects[1];
          q.name += "改";
          q.rootTasks[0].days = q.rootTasks[0].rate = rate;
          await save(data);
          await rebase();
        }
        await btn("预览更改").click();
        await btn("确认保存").click();
        await dialog.waitFor({ state: "hidden" });
        await page.reload();
        await openStudio();
        await row("b").locator(".studioName").click();
        const latest = await read();
        const slots = latest.data.projects[0].rootTasks
          .slice(0, 2)
          .map((t) => schedule(t, {}).slots.map((s) => [s.day, s.load]));
        console.log(JSON.stringify({ rate, before, slots }));
        assert.deepEqual(
          slots,
          rate === 0.63
            ? [
                [
                  [mon, 0.37],
                  [tue, 0.1],
                ],
                [[tue, 0.47]],
              ]
            : [
                [[mon, 0.47]],
                rate === 0.06
                  ? [[mon, 0.47]]
                  : [
                      [mon, 0.46],
                      [tue, 0.01],
                    ],
              ],
        );
        assert.equal(
          await dialog
            .locator('.studioBalance [title^="' + mon + '"]')
            .getAttribute("title"),
          mon + " 剩余 0 人日",
        );
      },
    );
