import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
import { makePan } from "./studio-pan-fixture.mjs";
const touch = !!process.env.STUDIO_PAN_TOUCH;
if (touch) process.env.WB_MOBILE = "1";
const toggle = !!process.env.STUDIO_PAN_TOGGLE;
const failed = [];
for (const holiday of [false, true])
  await studio(
    (p) => {
      p.to = "2027-01-31";
      p.phases = [{ id: "s", date: p.from, name: "研发", color: 0 }];
      p.marks = [{ id: "m", name: "交接", color: 1, date: p.to }];
      Object.assign(p.rootTasks[0], {
        start: "2027-01-14",
        owner: "p2",
        phaseDeadline: { id: "s", advance: 0 },
      });
    },
    async ({ page, row, dialog, btn, read, save, rebase }) => {
      await row("c").locator(".studioRank").press("ArrowDown");
      await row("a").locator(".studioName").click();
      const axis = dialog.locator("[data-axis-ruler]");
      const pan = await makePan(page, axis, touch);
      const state = () =>
        dialog.evaluate((root) => {
          const e = root.querySelector("[data-axis-ruler]");
          return {
            first: e.dataset.first,
            last: e.dataset.last,
            label: e.querySelector(".studioMarks").innerText,
            deadline: root.querySelectorAll(".studioDeadline").length,
            dates: [...e.querySelectorAll("[data-studio-day]")].map(
              (d) => d.dataset.studioDay,
            ),
          };
        });
      let before, next;
      if (toggle) {
        before = await state();
        await pan(1);
        next = await state();
        const rest = dialog.getByLabel("休息日");
        await rest.check();
        const shown = await state();
        if (holiday) {
          await pan(1);
          await pan(-1);
        }
        assert.deepEqual(await state(), shown);
        await rest.uncheck();
        assert.deepEqual(await state(), next);
        await pan(-1);
      } else {
        await pan(1);
        assert.equal((await state()).last, "2027-02-01");
        const d = (await read()).data;
        d.calendar[holiday ? "2027-02-01" : "2027-03-01"] = false;
        await save(d);
        await rebase();
        before = await state();
        await pan(1);
        next = await state();
        await pan(-1);
      }
      const back = await state();
      console.log({ holiday, before, next, back });
      assert.notEqual(before.first, next.first);
      assert.deepEqual(before.dates, back.dates);
      assert.equal(before.deadline, 1);
      assert.match(before.label, /交接/);
      if (JSON.stringify(before) !== JSON.stringify(back)) failed.push(holiday);
      await btn("撤销").click();
      assert.ok(await btn("预览更改").isDisabled());
      assert.equal((await read()).revision, toggle ? 2 : 3);
    },
    "2027-01-14",
  );
assert.deepEqual(failed, []);
