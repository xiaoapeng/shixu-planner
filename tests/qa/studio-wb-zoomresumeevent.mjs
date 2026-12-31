import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const failed = [];
const wait = !!process.env.STUDIO_EVENT_WAIT;
const rows = Number(process.env.STUDIO_EVENT_ROWS || 48);
const bounds = process.env.STUDIO_EVENT_BOUNDS === "1";
for (const day of bounds
  ? ["2000-01-01", "2028-02-29", wait ? "2099-12-30" : "2099-12-31"]
  : ["2027-02-05", "2027-02-06"])
  await studio(
    (p, data) => {
      if (day === "2028-02-29")
        for (let i = 1; i <= 29; i++)
          data.calendar["2028-02-" + String(i).padStart(2, "0")] = false;
      const b = p.rootTasks[1];
      for (let i = 4; i < rows; i++)
        p.rootTasks.push({ ...b, id: "e" + i, name: "事件" + i });
      Object.assign(p.rootTasks[rows - 3], {
        ...(wait
          ? { mode: "wait", waitUnit: "calendar", waitDays: 2 }
          : { mode: "event" }),
        days: 0,
        start: day,
      });
    },
    async ({ page, row, btn, read, dialog, openStudio }) => {
      const id = "e" + (rows - 3);
      const before = (await read()).data.projects[0].rootTasks;
      await row("b").locator(".studioRank").press("ArrowDown");
      await dialog.getByLabel("休息日").setChecked(false);
      if (process.env.STUDIO_EVENT_VIEW)
        await btn(process.env.STUDIO_EVENT_VIEW).click();
      await row(id).scrollIntoViewIfNeeded();
      await row(id).locator(".studioName").click();
      await btn("退出沉浸排期").click();
      await btn("保留并退出").click();
      await dialog.waitFor({ state: "hidden" });
      if (process.env.STUDIO_EVENT_RELOAD) await page.reload();
      await openStudio();
      await dialog.getByText(/已恢复本标签页的试排草稿/).waitFor();
      await page.waitForTimeout(400);
      const state = await row(id).evaluate((r) => {
        const v = r.closest(".studioView"),
          name = r.querySelector(".studioName"),
          rect = name.getBoundingClientRect();
        return {
          selected: name.ariaCurrent,
          active: r.contains(document.activeElement),
          visible: name.contains(
            document.elementFromPoint(rect.x + 8, rect.y + 10),
          ),
          top: v.scrollTop,
          bar: r.querySelector(".studioBar")?.title,
          ruler: v.querySelector("[data-axis-ruler]").dataset.first,
        };
      });
      console.log({ day, rows, state });
      if (!state.active || !state.visible || state.selected !== "true")
        failed.push(day);
      if (bounds) assert.ok(state.bar?.includes(day), state.bar);
      assert.equal((await read()).revision, 2);
      if (process.env.STUDIO_EVENT_COMMIT) {
        await btn("预览更改").click();
        await btn("确认保存").click();
        await dialog.waitFor({ state: "hidden" });
        const { revision, data } = await read();
        assert.equal(revision, 3);
        const expected = [before[0], before[2], before[1], ...before.slice(3)];
        assert.deepEqual(data.projects[0].rootTasks, before);
        assert.deepEqual(
          data.projects[0].studio.order,
          expected.map((t) => t.id),
        );
      }
    },
  );
assert.deepEqual(failed, []);
