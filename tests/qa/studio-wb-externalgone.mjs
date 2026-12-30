import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
import { schedule } from "../../src/domain/plan.ts";
const fri = "2027-01-29",
  sat = "2027-01-30",
  mon = "2027-02-01",
  tue = "2027-02-02";
for (const linked of [true, false])
  for (const restore of [false, true])
    for (const extra of [true, false]) {
      await studio(
        (p, data) => {
          p.from = fri;
          Object.assign(p.rootTasks[0], {
            owner: "p2",
            days: 0.91,
            ...(linked ? { predecessors: [{ id: "lead", lag: 0 }] } : {}),
          });
          data.calendar = { [sat]: extra };
          data.projects.push({
            ...p,
            id: "q",
            name: "外部",
            phases: [
              { id: "first", name: "值守", date: fri, color: 0 },
              { id: "last", name: "验收", date: sat, color: 1 },
            ],
            rootTasks: [
              { ...p.rootTasks[1], id: "lead", owner: "p0", start: fri },
            ],
            overheads: [
              {
                id: "o",
                name: "值守投入",
                mode: "phases",
                scope: "project",
                owner: "p2",
                rates: { first: 0.63, last: 0.37 },
              },
            ],
          });
        },
        async ({ row, btn, dialog, page, read, save, rebase, openStudio }) => {
          const original = await read();
          const pid = original.data.projects[0].id;
          await row("a").locator(".studioName").click();
          await btn("确认落位").click();
          const reduced = structuredClone(original.data);
          reduced.projects.pop();
          delete reduced.projects[0].rootTasks[0].predecessors;
          await save(reduced);
          await rebase();
          const preview = async () => {
            await btn("预览更改").click();
            const text = await dialog.locator(".studioPanelBody").innerText();
            await page.keyboard.press("Escape");
            return text;
          };
          const cleared = await preview();
          assert.ok(cleared.includes(fri + " – " + fri));
          if (restore) {
            const data = structuredClone(original.data);
            await assert.rejects(
              save({ ...data, projects: data.projects.slice().reverse() }),
              /编号已用于历史/,
            );
            assert.equal((await read()).revision, 3);
            await save(data, { restoreDeleted: true });
            await rebase();
            await btn("撤销").click();
            assert.ok(await btn("撤销").isDisabled());
            await btn("重做").click();
          }
          const display = await preview();
          const expected = !restore
            ? [[fri, 0.91]]
            : linked
              ? [
                  [extra ? sat : mon, 0.63],
                  [extra ? mon : tue, 0.28],
                ]
              : [
                  [fri, 0.37],
                  [extra ? sat : mon, 0.54],
                ];
          console.log({ linked, restore, extra, display });
          assert.ok(
            display.includes(expected[0][0] + " – " + expected.at(-1)[0]),
          );
          await btn("预览更改").click();
          await btn("确认保存").click();
          await dialog.waitFor({ state: "hidden" });
          await page.reload();
          await openStudio();
          await row("a").waitFor();
          const latest = await read();
          assert.equal(latest.revision, restore ? 5 : 4);
          assert.equal(latest.data.projects.length, restore ? 2 : 1);
          const a = latest.data.projects.find((p) => p.id === pid).rootTasks[0];
          assert.deepEqual(
            a.predecessors,
            restore && linked ? [{ id: "lead", lag: 0 }] : undefined,
          );
          assert.deepEqual(
            schedule(a, latest.data.calendar).slots.map((s) => [s.day, s.load]),
            expected,
          );
          if (restore)
            assert.deepEqual(
              latest.data.projects[1],
              original.data.projects[1],
            );
        },
      );
    }
