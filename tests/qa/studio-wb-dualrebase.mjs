import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
import { schedule } from "../../src/domain/plan.ts";
const first = "2027-01-29",
  sat = "2027-01-30",
  feb = "2027-02-01",
  tue = "2027-02-02";
const failed = [];
for (const edit of process.env.STUDIO_DUAL_EDIT
  ? ["custom", "parallel", "after"]
  : [""])
  for (const gate of [false, true])
    for (const weekend of [false, true]) {
      function update(data) {
        const q = data.projects[1];
        if (edit) {
          data.projects[0].rootTasks[0].delivery = {
            testDays: 4,
            unit: "calendar",
            strategy: edit,
            repair: 0.63,
            ...(edit === "custom" ? { profile: [0, 0.22, 0.41] } : {}),
          };
        }
        q.rootTasks[0].profile = [0.73, 0.36, 0.11];
        q.overheads[0].rate = 0.13;
        data.calendar = weekend ? { [sat]: true, [feb]: false } : {};
      }
      const outcomes = [];
      for (const remote of [false, true])
        await studio(
          (p, data) => {
            p.from = first;
            Object.assign(p.rootTasks[0], {
              days: 1.46,
              delivery: {
                testDays: 3,
                unit: "work",
                strategy: "custom",
                repair: 0.46,
                profile: [0.17, 0, 0.29],
              },
            });
            p.rootTasks[2].days = 0.45;
            p.rootTasks[2].predecessors = [
              { id: "a", lag: 0, ...(gate ? { gate: "release" } : {}) },
            ];
            data.projects.push({
              ...p,
              id: "q",
              name: "外部",
              rootTasks: [
                {
                  ...p.rootTasks[3],
                  id: "ext",
                  owner: "p2",
                  start: first,
                  days: 1.2,
                  profile: [0.19, 0.58, 0.43],
                },
              ],
              overheads: [
                {
                  id: "public",
                  name: "支持",
                  owner: "p2",
                  scope: "custom",
                  mode: "rate",
                  from: first,
                  to: tue,
                  rate: 0.06,
                },
              ],
            });
            if (!remote) update(data);
          },
          async ({
            page,
            row,
            dialog,
            btn,
            read,
            save,
            rebase,
            openStudio,
          }) => {
            const focus = (id) => row(id).locator(".studioName").click();
            await row("a").locator(".studioPick").click();
            await row("c")
              .locator(".studioPick")
              .click({ modifiers: ["Meta"] });
            const person = btn("分给周宁");
            await person.getByText(/预计/).waitFor();
            await person.click();
            await focus("a");
            await btn("确认落位").click();
            if (remote) {
              const data = (await read()).data;
              update(data);
              await save(data);
              await rebase();
            }
            const before = await read();
            await focus("c");
            const selected = await dialog.getByLabel("批次起点").inputValue();
            await btn("确认落位").click();
            await btn("预览更改").click();
            await btn("确认保存").click();
            await dialog.waitFor({ state: "hidden" });
            await page.reload();
            await openStudio();
            await row("a").waitFor();
            const after = await read();
            assert.equal(after.revision, before.revision + 1);
            assert.deepEqual(after.data.projects[1], before.data.projects[1]);
            const [a, , c] = after.data.projects[0].rootTasks;
            const plan = schedule(a, after.data.calendar);
            if (edit) {
              assert.equal(a.delivery.strategy, edit);
              assert.equal(a.delivery.repair, 0.63);
              assert.equal(
                plan.slots.reduce((n, s) => n + Math.round(s.load * 100), 0),
                146,
              );
              assert.equal(
                plan.repairSlots.reduce(
                  (n, s) => n + Math.round(s.load * 100),
                  0,
                ),
                63,
              );
            }
            console.log({
              edit,
              gate,
              weekend,
              remote,
              selected,
              start: a.start,
              release: plan.release,
              end: plan.end,
              c: c.start,
            });
            outcomes.push({ selected, plan, a, c });
          },
        );
      try {
        assert.deepEqual(outcomes[0], outcomes[1]);
      } catch {
        failed.push({ edit, gate, weekend });
      }
    }
assert.deepEqual(failed, []);
