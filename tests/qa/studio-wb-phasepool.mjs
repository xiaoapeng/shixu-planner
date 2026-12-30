import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
import { md, schedule } from "../../src/domain/plan.ts";
const fri = "2027-01-29",
  sat = "2027-01-30",
  mon = "2027-02-01",
  tue = "2027-02-02";
function configure(data, extra, early) {
  data.calendar = { [sat]: extra };
  data.projects[1].phases[0].date = early ? sat : mon;
}
function expected(extra, early) {
  return extra
    ? early
      ? [
          [fri, 0.54],
          [sat, 0.13],
          [mon, 0.01],
          [tue, 0.01],
        ]
      : [
          [fri, 0.54],
          [sat, 0.15],
        ]
    : [
        [fri, 0.53],
        [mon, 0.01],
        [tue, 0.15],
      ];
}
for (const extra of [false, true])
  for (const early of [true, false])
    for (const remote of [false, true])
      await studio(
        (p, data) => {
          p.from = fri;
          p.rootTasks[0].days = 0.69;
          const q = {
            ...p,
            id: "q",
            name: "外部",
            phases: [
              { id: "mid", name: "验收", date: sat, color: 1 },
              { id: "begin", name: "研发", date: fri, color: 0 },
              { id: "end", name: "发布", date: tue, color: 2 },
            ],
            rootTasks: [
              {
                ...p.rootTasks[1],
                id: "ext",
                start: mon,
                owner: "p2",
                days: 0.12,
                rate: 0.12,
              },
              ...["one", "two"].map((id) => ({
                ...p.rootTasks[2],
                id,
                owner: "p0",
                start: fri,
                days: 0.1,
              })),
            ],
            overheads: [
              {
                id: "o1",
                owner: "p2",
                name: "阶段值守",
                scope: "project",
                mode: "phases",
                rates: { begin: 0.45, mid: 0.86, end: 0.2 },
              },
              {
                id: "o2",
                owner: "p2",
                name: "临时分摊",
                mode: "fixed",
                scope: "custom",
                from: fri,
                to: mon,
                days: 0.03,
              },
              {
                id: "o3",
                owner: "p0",
                name: "其他值守",
                mode: "rate",
                scope: "phase",
                phaseId: "mid",
                rate: 0.01,
              },
            ],
          };
          data.projects.push(q);
          configure(data, remote ? !extra : extra, remote ? !early : early);
        },
        async ({ row, dialog, btn, read, save, page, rebase, openStudio }) => {
          await row("a").locator(".studioPick").click();
          const person = btn("分给周宁");
          await person.getByText(/预计|可先分人/).waitFor();
          const label = await person.innerText();
          console.log({ extra, early, remote, label });
          assert.ok(
            label.includes(
              "预计 " +
                md(
                  expected(remote ? !extra : extra, remote ? !early : early).at(
                    -1,
                  )[0],
                ) +
                " 完成",
            ),
          );
          await person.click();
          await btn("确认落位").click();
          if (remote) {
            const data = (await read()).data;
            configure(data, extra, early);
            await save(data);
            await rebase();
          }
          const before = await read();
          await btn("预览更改").click();
          await btn("确认保存").click();
          await dialog.waitFor({ state: "hidden" });
          await page.reload();
          await openStudio();
          await row("a").locator(".studioName").click();
          const latest = await read();
          assert.equal(latest.revision, before.revision + 1);
          assert.deepEqual(latest.data.projects[1], before.data.projects[1]);
          const slots = schedule(
            latest.data.projects[0].rootTasks[0],
            latest.data.calendar,
          ).slots;
          console.log({ slots });
          assert.deepEqual(
            slots.map((s) => [s.day, s.load]),
            expected(extra, early),
          );
          const check = async (day, left) =>
            assert.equal(
              await dialog
                .locator('.studioBalance [title^="' + day + '"]')
                .getAttribute("title"),
              day + " 剩余 " + left + " 人日",
            );
          await check(fri, 0);
          if (extra) await check(sat, early ? 0 : 0.39);
          await btn("下月").click();
          await check(mon, extra && !early ? 0.01 : 0);
          await check(tue, extra ? (early ? 0.79 : 0.8) : 0.65);
        },
      );
