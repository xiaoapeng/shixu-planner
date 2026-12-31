import { makePan } from "./studio-pan-fixture.mjs";
import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const touch = !!process.env.STUDIO_PAN_TOUCH;
if (touch) process.env.WB_MOBILE = "1";
const end = "2027-01-31",
  results = [];
await studio(
  (p) => {
    p.to = end;
    p.phases = [{ id: "s", date: p.from, name: "研发", color: 0 }];
    p.marks = [{ id: "m", date: end, name: "交接", color: 1 }];
    Object.assign(p.rootTasks[0], {
      start: "2027-01-14",
      owner: "p2",
      phaseDeadline: { id: "s", advance: 0 },
    });
  },
  async ({ page, dialog, btn, row, read }) => {
    const axis = dialog.locator("[data-axis-ruler]");
    const pan = await makePan(page, axis, touch);
    const state = () =>
      dialog.evaluate((root) => {
        const e = root.querySelector("[data-axis-ruler]");
        return {
          first: e.dataset.first,
          last: e.dataset.last,
          marks: root.querySelector(".studioMarks").innerText,
          deadline: root.querySelectorAll(".studioDeadline").length,
          lines: root.querySelectorAll(".studioShade.milestone").length,
          dates: [...root.querySelectorAll("[data-studio-day]")]
            .map((d) => d.dataset.studioDay)
            .join(","),
        };
      });
    await row("c").locator(".studioRank").press("ArrowDown");
    await row("a").locator(".studioName").click();
    for (const rest of [true, false]) {
      await dialog.getByLabel("休息日").setChecked(rest);
      for (const mode of ["默认", "周"]) {
        await btn("今天").click();
        if (mode === "周") await btn("周").click();
        const before = await state();
        await pan(1);
        const next = await state();
        await pan(-1);
        const back = await state();
        console.log({ rest, mode, before, next, back });
        for (const s of [before, next, back]) {
          const visible = s.first <= end && s.last >= end;
          assert.equal(s.lines, Number(visible));
          assert.equal(s.deadline, Number(visible));
          assert.equal(s.marks.includes("交接"), visible);
        }
        results.push({
          rest,
          mode,
          moved: before.first !== next.first,
          restored: JSON.stringify(before) === JSON.stringify(back),
          before: before.last,
          back: back.last,
        });
      }
    }
    await btn("撤销").click();
    assert.ok(await btn("预览更改").isDisabled());
    assert.equal((await read()).revision, 2);
  },
  "2027-01-14",
);
console.log(results);
assert.ok(results.every((r) => r.moved && r.restored));
