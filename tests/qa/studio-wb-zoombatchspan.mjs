import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
import { schedule } from "../../src/domain/plan.ts";
const results = [];
const remote = process.env.STUDIO_SPAN_REBASE === "1";
const external = remote || process.env.STUDIO_SPAN_EXTERNAL === "1";
const forecast = process.env.STUDIO_SPAN_FORECAST === "1";
for (const firstDays of [2, 1])
  await studio(
    (p, data) => {
      p.from = "2027-01-04";
      if (forecast) p.rootTasks[0].owner = "p2";
      p.rootTasks[0].days = firstDays;
      p.rootTasks[1].days = 3 - firstDays;
      Object.assign(p.rootTasks[2], { owner: "p2", start: "2027-01-04" });
      if (external) {
        p.rootTasks[0].days = firstDays === 2 ? 1.15 : 0.4;
        p.rootTasks[1].days = firstDays === 2 ? 1 : 1.75;
        const entries = [
          ["jan", "2027-01-29", 0.6],
          ["feb", "2027-02-01", 0.25],
        ];
        data.projects.push({
          ...p,
          id: "other",
          name: "外部",
          rootTasks: entries.map(([id, start, rate]) => ({
            ...p.rootTasks[3],
            id,
            name: id,
            owner: "p0",
            start,
            rate,
            days: rate,
          })),
          studio: {
            order: ["jan", "feb"],
            batches: [],
            fixed: entries.map(([id, from, rate]) => ({
              id,
              from,
              to: from,
              rate,
            })),
          },
        });
      }
      p.studio = { order: [..."abcd"], batches: [], fixed: [] };
    },
    async ({ row, dialog, btn, read, page, openStudio, save, rebase }) => {
      let outside = (await read()).data.projects[1];
      const choose = (id) => row(id).locator(".studioName").click();
      const field = dialog.getByLabel("批次起点");
      await choose("c");
      await btn("下月").click();
      if (forecast) {
        await choose("a");
        await field.fill("2027-01-29");
      }
      await row("a").locator(".studioPick").click();
      for (const id of ["b", "d"])
        await row(id)
          .locator(".studioPick")
          .click({ modifiers: ["ControlOrMeta"] });
      const person = btn("分给林晓");
      await person.getByText(/预计/).waitFor();
      const label = await person.innerText();
      console.log({ firstDays, label });
      await person.click();
      await choose("d");
      const original = await field.inputValue();
      await choose("b");
      await field.fill("2027-01-29");
      await btn("确认落位").click();
      if (process.env.STUDIO_SPAN_RELOAD) {
        await btn("退出沉浸排期").click();
        await btn("保留并退出").click();
        await dialog.waitFor({ state: "hidden" });
        await page.reload();
        await openStudio();
      }
      await choose("d");
      if (remote) {
        const next = (await read()).data;
        outside = next.projects[1];
        outside.rootTasks.push({
          ...outside.rootTasks[0],
          id: "extra",
          name: "额外占用",
          start: "2027-02-02",
          days: 0.4,
          rate: 0.4,
        });
        outside.studio.order.push("extra");
        outside.studio.fixed.push({
          id: "extra",
          from: "2027-02-02",
          to: "2027-02-02",
          rate: 0.4,
        });
        await save(next);
        await rebase();
        await btn("撤销").click();
        await choose("d");
        assert.equal(await field.inputValue(), "2027-02-01");
        await btn("重做").click();
        await choose("d");
      }
      const suggested = await field.inputValue();
      await btn("确认落位").click();
      await btn("预览更改").click();
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
      const { data, revision } = await read();
      const p = data.projects[0],
        saved = p.rootTasks[3].start;
      const slots = p.rootTasks
        .slice(0, 2)
        .flatMap((t) => schedule(t, data.calendar).slots);
      console.log(
        JSON.stringify({ firstDays, original, suggested, saved, slots }),
      );
      assert.equal(revision, remote ? 4 : 3);
      if (remote)
        assert.deepEqual(schedule(p.rootTasks[3], data.calendar).slots, [
          { day: "2027-02-03", load: 0.6 },
          { day: "2027-02-04", load: 0.4 },
        ]);
      assert.deepEqual(data.projects[1], outside);
      assert.deepEqual(
        slots.map((t) => t.load),
        remote ? [0.4, 0.75, 0.6, 0.4] : external ? [0.4, 0.75, 1] : [1, 1, 1],
      );
      assert.deepEqual(p.studio.batches, [["a", "b"]]);
      results.push({ label, original, suggested, saved, slots });
    },
  );
assert.deepEqual(results[1], results[0]);

assert.equal(results[0].saved, "2027-02-03");
