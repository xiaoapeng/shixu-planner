import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
import { schedule } from "../../src/domain/plan.ts";
const fri = "2027-01-29",
  sat = "2027-01-30",
  mon = "2027-02-01";
for (const over of [false, true])
  for (const early of [false, true])
    for (const local of [false, true])
      await studio(
        (p, data) => {
          p.from = fri;
          for (const t of p.rootTasks) t.owner = "p2";
          Object.assign(p.rootTasks[0], { days: 0.4, rate: 0.2 });
          Object.assign(p.rootTasks[1], { days: 0.9, rate: 0.45 });
          Object.assign(p.rootTasks[2], { days: 0.57 });
          p.studio = { order: [..."abcd"], fixed: [], batches: [] };
          data.projects.push({
            ...p,
            id: "q",
            name: "外部",
            studio: undefined,
            rootTasks: [
              {
                ...p.rootTasks[3],
                id: "ext",
                owner: "p2",
                days: over ? 0.56 : 0.54,
                rate: over ? 0.56 : 0.54,
                start: sat,
              },
            ],
          });
          if (local) data.calendar[sat] = true;
        },
        async ({ row, page, btn, dialog, read, save, rebase, openStudio }) => {
          const fix = async (id, to, rate) => {
            await row(id).locator(".studioOwner").click();
            await btn("设为固定投入").click();
            await dialog.getByLabel("固定开始日期").fill(fri);
            await dialog.getByLabel("固定结束日期").fill(to);
            await dialog.getByLabel("每工作日投入（人日）").fill(rate);
            await btn("应用固定投入").click();
          };
          const drop = async () => {
            await row("a").locator(".studioFixed").click();
            await btn("退回待分配").click();
          };
          await fix("a", local ? sat : mon, "0.2");
          if (early) await drop();
          await fix("b", mon, "0.45");
          if (!early) await drop();
          await row("c").locator(".studioName").click();
          await dialog.getByLabel("批次起点").fill(fri);
          await btn("确认落位").click();
          if (!local) {
            const data = (await read()).data;
            data.calendar[sat] = true;
            await save(data);
            await rebase();
          }
          const before = await read();
          if (!(await btn("预览更改").isEnabled()))
            console.log((await dialog.innerText()).slice(-230));
          await btn("预览更改").click();
          const preview = await dialog.locator(".studioPanelBody").innerText();
          await btn("确认保存").click();
          await dialog.waitFor({ state: "hidden" });
          await page.reload();
          await openStudio();
          await row("c").locator(".studioName").click();
          const latest = await read(),
            p = latest.data.projects[0],
            [a, b, c] = p.rootTasks;
          assert.equal(latest.revision, before.revision + 1);
          assert.deepEqual(latest.data.projects[1], before.data.projects[1]);
          const slots = schedule(c, latest.data.calendar).slots;
          console.log(
            JSON.stringify({
              over,
              early,
              local,
              days: [a.days, b.days],
              slots,
            }),
          );
          assert.deepEqual(p.studio.fixed, [
            { id: "b", from: fri, to: mon, rate: 0.45 },
          ]);
          assert.equal(a.days, 0.4);
          assert.equal(a.owner, "");
          assert.equal(b.days, 1.35);
          assert.ok(preview.includes("1.35 人日"));
          assert.deepEqual(
            slots,
            over
              ? [
                  { day: fri, load: 0.55 },
                  { day: mon, load: 0.02 },
                ]
              : [
                  { day: fri, load: 0.55 },
                  { day: sat, load: 0.01 },
                  { day: mon, load: 0.01 },
                ],
          );
          assert.equal(
            await dialog
              .locator('.studioBalance [title^="' + sat + '"]')
              .getAttribute("title"),
            sat + (over ? " 剩余 -0.01 人日" : " 剩余 0 人日"),
          );
        },
      );
