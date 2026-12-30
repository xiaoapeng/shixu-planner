import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
process.env.WB_MOBILE = "1";
const first = "2027-01-28";
const off = new Set([
  "2027-02-01",
  "2027-02-08",
  "2027-02-09",
  "2027-02-10",
  "2027-02-11",
  "2027-02-12",
]);
const on = new Set(["2027-01-30", "2027-02-20"]);
const dates = Array.from({ length: 80 }, (_, n) =>
  new Date(Date.parse(first) + 86400000 * n).toISOString().slice(0, 10),
).filter(
  (d) =>
    on.has(d) || (!off.has(d) && ![0, 6].includes(new Date(d).getUTCDay())),
);
for (const kind of ["studioBar", "studioHandle"]) {
  await studio(
    (p, data) => {
      p.from = first;
      p.to = "2027-02-03";
      for (const d of on) data.calendar[d] = true;
      for (const d of off) data.calendar[d] = false;
      Object.assign(p.rootTasks[0], {
        owner: "p2",
        start: first,
        days: 1.01,
        profile: [0.33, 0.68],
      });
      p.studio = { order: [..."abcd"], batches: [["a"]], fixed: [] };
    },
    async ({ page, btn, dialog, row, read }) => {
      await page.setViewportSize({
        width: +process.env.STUDIO_WALK_WIDTH || 390,
        height: 844,
      });
      await row("a").locator(".studioName").click();
      if (process.env.STUDIO_WALK_REST)
        await dialog.getByLabel("休息日").setChecked(true);
      await btn("日").click();
      const input = dialog.getByLabel("批次起点");
      await row("a")
        .locator("." + kind)
        .focus();
      let pos = 0;
      const end = +process.env.STUDIO_WALK_DAYS || 23;
      for (const step of [1, -1])
        for (let i = 0; i < end; i++) {
          await page.keyboard.press(step === 1 ? "ArrowRight" : "ArrowLeft");
          pos += step;
          const date = await input.inputValue();
          const state = await dialog.evaluate((root) => {
            const axis = root.querySelector("[data-axis-ruler]"),
              bar = root
                .querySelector('[data-studio-task="a"] .studioBar')
                ?.getBoundingClientRect(),
              v = root.querySelector(".studioView"),
              label = v
                .querySelector(".studioLabelHead")
                .getBoundingClientRect();
            return {
              ...axis.dataset,
              focus: document.activeElement.className,
              visible:
                bar &&
                bar.x < v.getBoundingClientRect().right &&
                bar.right > label.right,
            };
          });
          if (
            date !== dates[pos] ||
            !state.visible ||
            !state.focus.includes(kind)
          )
            console.log({
              i,
              pos,
              step,
              date,
              expected: dates[pos],
              kind,
              state,
            });
          assert.equal(date, dates[pos]);
          assert.ok(state.visible);
          assert.ok(state.focus.includes(kind));
        }
      assert.ok(await btn("预览更改").isDisabled());
      await page.keyboard.press("ArrowRight");
      await btn("预览更改").click();
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
      const data = await read();
      const task = data.data.projects[0].rootTasks[0];
      console.log({ kind, end, saved: task.start, curve: task.profile });
      assert.equal(task.start, dates[1]);
      assert.deepEqual(task.profile, [0.33, 0.68]);
      assert.equal(data.revision, 3);
    },
    first,
  );
}
