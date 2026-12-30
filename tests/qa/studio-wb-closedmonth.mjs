import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
import { schedule, md } from "../../src/domain/plan.ts";
const fri = "2027-01-29",
  sun = "2027-02-28",
  mon = "2027-03-01",
  tue = "2027-03-02",
  wed = "2027-03-03",
  thu = "2027-03-04";
const results = [];
for (const open of [false, true])
  for (const remote of [false, true])
    await studio(
      (p, data) => {
        p.from = fri;
        data.calendar = Object.fromEntries(
          Array.from({ length: 28 }, (_, i) => [
            "2027-02-" + String(i + 1).padStart(2, "0"),
            false,
          ]),
        );
        data.calendar[sun] = remote ? !open : open;
        const [a, b, c] = p.rootTasks;
        a.predecessors = [{ id: "gate", lag: 0 }];
        a.days = 1.1;
        c.days = 0.95;
        data.projects.push({
          ...p,
          id: "q",
          name: "外部",
          rootTasks: [
            { ...b, id: "gate", start: fri, owner: "p0" },
            {
              ...b,
              id: "ext",
              owner: "p2",
              start: mon,
              days: 1.4,
              profile: [0.63, 0.77],
            },
          ],
        });
      },
      async ({ page, btn, dialog, row, read, save, rebase, openStudio }) => {
        const focus = (id) => row(id).locator(".studioName").click();
        await row("a").locator(".studioPick").click();
        await row("c")
          .locator(".studioPick")
          .click({ modifiers: ["Meta"] });
        const person = btn("分给周宁");
        await person.getByText(/预计|可先分人/).waitFor();
        const label = await person.innerText();
        await person.click();
        await focus("a");
        await btn("确认落位").click();
        if (remote) {
          const data = (await read()).data;
          data.calendar[sun] = open;
          await save(data);
          await rebase();
        }
        await focus("c");
        const proposed = await dialog.getByLabel("批次起点").inputValue();
        await btn("确认落位").click();
        await btn("预览更改").click();
        const before = await read();
        await btn("确认保存").click();
        await dialog.waitFor({ state: "hidden" });
        await page.reload();
        await openStudio();
        await row("a").waitFor();
        const latest = await read();
        assert.equal(latest.revision, before.revision + 1);
        assert.deepEqual(latest.data.projects[1], before.data.projects[1]);
        const [a, , c] = latest.data.projects[0].rootTasks;
        const slots = (t) =>
          schedule(t, latest.data.calendar).slots.map((s) => [s.day, s.load]);
        console.log(
          JSON.stringify({
            open,
            remote,
            label,
            proposed,
            a: slots(a),
            c: slots(c),
          }),
        );
        assert.deepEqual(
          slots(a),
          open
            ? [
                [sun, 1],
                [mon, 0.1],
              ]
            : [
                [mon, 0.37],
                [tue, 0.23],
                [wed, 0.5],
              ],
        );
        assert.deepEqual(
          slots(c),
          open
            ? [
                [tue, 0.23],
                [wed, 0.72],
              ]
            : [[thu, 0.95]],
        );
        assert.ok(
          label.includes(
            "预计 " + md((remote ? !open : open) ? wed : thu) + " 完成",
          ),
        );
        results.push([proposed, a, c]);
      },
    );
assert.deepEqual(results[0], results[1]);
assert.deepEqual(results[2], results[3]);
