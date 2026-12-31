import { makePan } from "./studio-pan-fixture.mjs";
import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const touch = !!process.env.STUDIO_PAN_TOUCH;
if (touch) process.env.WB_MOBILE = "1";
const failed = [];
for (const low of [false, true]) {
  const from = low ? "2000-01-01" : "2099-12-01",
    mark = low ? "2000-01-08" : "2099-09-30";
  await studio(
    (p, data) => {
      p.from = from;
      p.to = low ? "2000-01-31" : "2099-12-31";
      if (low) data.calendar = { [from]: true, "2000-01-07": false };
      // The last three-month view now starts on October 1. Keep a hidden
      // non-working milestone immediately outside its left boundary.
      else data.calendar[mark] = false;
      p.marks = [{ id: "mp", name: "界外节点", color: 0, date: mark }];
      Object.assign(p.rootTasks[0], { start: from, owner: "p2" });
    },
    async ({ page, dialog, row, read, btn }) => {
      await row("c").locator(".studioRank").press("ArrowDown");
      await row("a").locator(".studioName").click();
      await btn(low ? "日" : "月").click();
      const axis = dialog.locator("[data-axis-ruler]");
      const pan = await makePan(page, axis, touch);
      const state = () =>
        axis.evaluate((e) => ({
          first: e.dataset.first,
          last: e.dataset.last,
          label: e.querySelector(".studioMarks").innerText,
          cell: e.dataset.cell,
        }));
      const before = await state();
      const picker = dialog.getByLabel("排期月份");
      if (!low) assert.equal(await picker.inputValue(), "2099-12");
      await pan(low ? 1 : -1);
      const moved = await state();
      await pan(low ? -1 : 1);
      const after = await state();
      if (!low) assert.equal(await picker.inputValue(), "2099-12");
      console.log({ low, before, moved, after });
      assert.equal(before.first, low ? "2000-01-01" : "2099-10-01");
      assert.equal(before.label, "");
      assert.notEqual(before.first, moved.first);
      if (JSON.stringify(before) !== JSON.stringify(after)) failed.push(mark);
      await btn("撤销").click();
      assert.ok(await btn("预览更改").isDisabled());
      assert.equal((await read()).revision, 2);
    },
    from,
  );
}
assert.deepEqual(failed, []);
