import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const failures = [];
for (const [month, expected, step, back, dir, reverse] of [
  ["2000-01", "2000-02", "下月", "上月", "ArrowRight", "ArrowLeft"],
  ["2099-12", "2099-11", "上月", "下月", "ArrowLeft", "ArrowRight"],
  ["2028-02", "2028-03", "下月", "上月", "ArrowRight", "ArrowLeft"],
]) {
  await studio(
    (p, data) => {
      p.from = month + "-01";
      p.to = month + "-27";
      const start = month + "-15";
      data.calendar[start] = true;
      Object.assign(p.rootTasks[0], { owner: "p2", start });
    },
    async ({ dialog, btn, row, read }) => {
      await row("a").locator(".studioName").click();
      const axis = dialog.locator("[data-axis-ruler]");
      const state = async () => ({
        dates: await axis.evaluate((el) => [el.dataset.first, el.dataset.last]),
        month: await dialog.getByLabel("排期月份").inputValue(),
        enabled: await btn(back).isEnabled(),
      });
      await btn("月").click();
      const start = await state();
      assert.equal(start.month, month);
      await axis.press(dir);
      const away = await state();
      assert.notDeepEqual(away.dates, start.dates);
      await axis.press(reverse);
      const returned = await state();
      assert.deepEqual(returned.dates, start.dates);
      await btn(step).click();
      const next = await state();
      console.log({ month, start, away, returned, next });
      if (
        returned.month !== month ||
        returned.enabled !== start.enabled ||
        next.month !== expected
      )
        failures.push([month, returned.month, next.month]);
      assert.equal((await read()).revision, 2);
    },
    month + "-01",
  );
}
assert.deepEqual(failures, []);
