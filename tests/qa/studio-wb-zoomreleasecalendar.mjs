import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
for (const gate of [true, false])
  await studio(
    (p, data) => {
      p.from = "2027-01-25";
      p.to = "2027-02-12";
      const [a, b, c, d] = p.rootTasks;
      Object.assign(a, {
        owner: "p2",
        start: "2027-01-29",
        days: 1.2,
        profile: [0.15, 0.65, 0.2],
        delivery: {
          testDays: 2,
          unit: "work",
          strategy: "custom",
          repair: 0.2,
          profile: [0, 0.2],
        },
      });
      Object.assign(b, {
        owner: "p0",
        start: "2027-02-05",
        predecessors: [{ id: "a", lag: 0, ...(gate && { gate: "release" }) }],
      });
      Object.assign(c, { owner: "p2", start: "2027-02-08" });
      p.rootTasks.push({ ...d, name: "任务e", id: "e" });
      p.studio = { order: [..."acbde"], batches: [["a", "c"]], fixed: [] };
      data.calendar = { "2027-01-30": true, "2027-02-01": false };
    },
    async ({ btn, row, read, save, rebase, dialog, page }) => {
      const original = (await read()).data.projects[0].rootTasks;
      await row("d").locator(".studioRank").press("ArrowDown");
      await btn("下月").click();
      for (const changed of [false, true]) {
        if (changed) {
          const data = (await read()).data;
          data.calendar["2027-02-01"] = true;
          await save(data);
          await rebase();
        }
        for (const folded of [false, true, false]) {
          if (folded) await btn("折叠A批").click();
          else if (await btn("展开A批").isVisible())
            await btn("展开A批").click();
          await page.evaluate(
            () =>
              new Promise((r) =>
                requestAnimationFrame(() => requestAnimationFrame(r)),
              ),
          );
          const pos = await dialog
            .locator("[data-studio-edge]")
            .evaluateAll((es) =>
              es.map((e) => {
                const b = e.querySelector("circle").getBoundingClientRect(),
                  x = b.x + b.width / 2;
                return [...document.querySelectorAll("[data-studio-day]")].find(
                  (d) => {
                    const q = d.getBoundingClientRect();
                    return q.x <= x && x < q.right;
                  },
                )?.dataset.studioDay;
              }),
            );
          const wanted = "2027-02-0" + ((gate ? 2 : 4) - Number(changed));
          console.log({ gate, folded, changed, pos, wanted });
          assert.deepEqual(pos, [wanted]);
        }
      }
      await btn("预览更改").click();
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
      const latest = await read();
      assert.equal(latest.revision, 4);
      assert.deepEqual(latest.data.projects[0].rootTasks, original);
      assert.equal(latest.data.calendar["2027-02-01"], true);
      assert.deepEqual(latest.data.projects[0].studio.order, [..."acbed"]);
    },
    "2027-01-25",
  );
