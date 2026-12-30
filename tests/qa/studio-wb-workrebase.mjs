import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
import { schedule } from "../../src/domain/plan.ts";
const day = "2027-01-29",
  sat = "2027-01-30",
  mon = "2027-02-01",
  tue = "2027-02-02";
for (const weekend of [false, true])
  for (const correction of [0, 0.91])
    for (const update of [false, true])
      await studio(
        (p, data) => {
          p.from = day;
          Object.assign(p.rootTasks[0], { owner: "p0", days: 0.94 });
          data.projects.push({
            ...p,
            id: "q",
            name: "外部",
            rootTasks: [
              {
                ...p.rootTasks[0],
                id: "ext",
                owner: "p2",
                start: day,
                days: 0.89,
                profile: [0.39, 0.5],
              },
            ],
            overheads: [
              {
                id: "call",
                name: "值班",
                owner: "p2",
                scope: "custom",
                mode: "rate",
                from: day,
                to: mon,
                rate: 0.13,
              },
            ],
          });
        },
        async ({
          api,
          group,
          read,
          save,
          page,
          dialog,
          btn,
          openStudio,
          row,
          rebase,
        }) => {
          const log = async (task, days) =>
            api("logEffort", {
              group,
              revision: (await read()).revision,
              task,
              days,
              day,
              stage: task === "call" ? "overhead" : "development",
            });
          await row("a").locator(".studioOwner").click();
          await btn("分给周宁").click();
          await row("a").locator(".studioName").click();
          await btn("确认落位").click();
          await log("a", 0.33);
          await log("ext", 0.81);
          await log("ext", correction);
          await log("call", 0);
          if (update || weekend) {
            const data = (await read()).data;
            data.calendar = { [sat]: weekend };
            if (update) data.projects[1].rootTasks[0].profile = [0.86, 0.03];
            await save(data);
          }
          const before = await read();
          assert.equal(before.work.events.length, 4);
          assert.equal(before.work.ledger.length, 3);
          await rebase();
          await btn("预览更改").click();
          await btn("确认保存").click();
          await dialog.waitFor({ state: "hidden" });
          await page.reload();
          await openStudio();
          await row("a").waitFor();
          const after = await read();
          assert.equal(after.revision, before.revision + 1);
          assert.deepEqual(after.data.projects[1], before.data.projects[1]);
          assert.deepEqual(after.work.ledger, before.work.ledger);
          const [a] = after.data.projects[0].rootTasks;
          assert.equal(a.owner, "p2");
          const slots = schedule(a, after.data.calendar).slots;
          console.log({ weekend, correction, update, slots });
          assert.deepEqual(slots, [
            { day, load: update ? 0.01 : 0.48 },
            { day: weekend ? sat : mon, load: update ? 0.84 : 0.37 },
            { day: weekend ? mon : tue, load: 0.09 },
          ]);
          await log("a", 0.21);
          const final = await read();
          assert.deepEqual(final.data, after.data);
          assert.deepEqual(
            final.work.ledger.map((x) => [x.task, x.person, x.days]).sort(),
            [
              ["a", "p0", 0.33],
              ["a", "p2", 0.21],
              ["call", "p2", 0],
              ["ext", "p2", correction],
            ],
          );
        },
        day,
      );
