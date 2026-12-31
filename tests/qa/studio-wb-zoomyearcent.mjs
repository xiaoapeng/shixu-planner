import assert from "node:assert/strict";
import { mock } from "node:test";
process.env.WB_ZONE ||= "America/Los_Angeles";
process.env.WB_PLAYWRIGHT ||= process.env.PLAYWRIGHT_MODULE || "playwright";
process.env.PLAYWRIGHT_MODULE = new URL(
  "./studio-zone-fixture.mjs",
  import.meta.url,
).href;
const { studio } = await import("./studio-wb-fixture.mjs");
import { schedule } from "../../src/domain/plan.ts";
import { today } from "../../src/runtime.ts";
const total = Number(process.env.STUDIO_YEAR_EFFORT || "0.87");
assert.ok([0.85, 0.86, 0.87].includes(total));
const zone = process.env.WB_ZONE === "Pacific/Kiritimati" ? -840 : 480;
const day = "2026-12-31",
  instant = "2026-12-31T16:00:00Z",
  makeupDay = "2027-01-02";
// A Beijing year change falls within one local date in both test zones.
const time = Date.parse(instant);
mock.timers.enable({ apis: ["Date"], now: time - 5000 });
try {
  await studio(
    (p, data) => {
      p.from = day.slice(0, 7) + "-01";
      p.to = "2027-01-31";
      data.calendar["2027-01-01"] = false;
      data.calendar[makeupDay] = true;
      data.calendar[day] = true;
      const [a, b] = p.rootTasks;
      Object.assign(a, { owner: "p2", days: total });
      Object.assign(b, {
        owner: "p0",
        start: makeupDay,
        predecessors: [{ id: "a", lag: 0 }],
      });
      data.projects.push({
        ...p,
        id: "q",
        name: "外部",
        rootTasks: [
          { ...a, id: "ext", start: day, days: 0.75, profile: [0.6, 0.15] },
        ],
      });
    },
    async ({ page, dialog, btn, row, read, save, rebase, openStudio }) => {
      await page.clock.setFixedTime(new Date(Date.now()));
      const offset = () => page.evaluate(() => new Date().getTimezoneOffset());
      const offsets = [await offset()];
      await row("c").locator(".studioRank").press("ArrowDown");
      const choose = () => row("a").locator(".studioName").click();
      await choose();
      const input = dialog.getByLabel("批次起点");
      await input.fill(day);
      await btn("退出沉浸排期").click();
      await btn("保留并退出").click();
      await dialog.waitFor({ state: "hidden" });
      await page.reload();
      await openStudio();
      await choose();
      assert.equal(await input.inputValue(), day);
      await btn("周").click();
      mock.timers.setTime(time + 5000);
      await page.clock.setFixedTime(new Date(Date.now()));
      offsets.push(await offset());
      console.log({ instant, offsets });
      assert.deepEqual(offsets, [zone, zone]);
      assert.equal(today(), "2027-01-01");
      const next = (await read()).data;
      next.projects[1].rootTasks[0].profile = [0.61, 0.14];
      await save(next);
      await rebase();
      await choose();
      assert.equal(await input.inputValue(), "2027-01-01");
      await btn("确认落位").click();
      await btn("预览更改").click();
      await btn("确认保存").click();
      await btn("保存并顺延 1 项", page).click();
      await dialog.waitFor({ state: "hidden" });
      const latest = await read(),
        p = latest.data.projects[0];
      assert.equal(latest.revision, 4);
      assert.deepEqual(latest.data.projects[1], next.projects[1]);
      const slots = schedule(p.rootTasks[0], latest.data.calendar).slots;
      console.log(slots, p.rootTasks[1].start);
      assert.deepEqual(
        slots.map((s) => [s.day, s.load]),
        [
          [makeupDay, Math.min(total, 0.86)],
          ...(total > 0.86 ? [["2027-01-04", 0.01]] : []),
        ],
      );
      assert.equal(
        p.rootTasks[1].start,
        total > 0.86 ? "2027-01-05" : "2027-01-04",
      );
      assert.deepEqual(p.studio.order, [..."abdc"]);
    },
    day,
  );
} finally {
  mock.timers.reset();
}
