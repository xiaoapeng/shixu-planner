import { studio } from "./studio-wb-fixture.mjs";
import assert from "node:assert/strict";
const failures = [];
for (const [month, begin, end] of [
  ["2000-01", "2000-01-01", "2000-03-31"],
  ["2099-12", "2099-10-01", "2099-12-31"],
  ["2028-02", "2028-01-01", "2028-03-31"],
]) {
  const day = month + "-15";
  await studio(
    (p, data) => {
      p.from = month + "-01";
      p.to = month + "-27";
      data.calendar[day] = true;
      Object.assign(p.rootTasks[0], { owner: "p2", start: day });
    },
    async ({ dialog, btn, row, read }) => {
      await row("a").locator(".studioName").click();
      const axis = dialog.locator("[data-axis-ruler]");
      for (const mode of ["日", "周", "月"]) {
        await btn(mode).click();
        const { first, last } = await axis.evaluate((el) => ({
          ...el.dataset,
        }));
        const count = 1 + (Date.parse(last) - Date.parse(first)) / 86400000;
        console.log({ month, mode, first, last, count });
        if (
          mode === "月"
            ? first !== begin || last !== end
            : count !== (mode === "日" ? 7 : 35)
        )
          failures.push([month, mode, count]);
      }
      assert.equal((await read()).revision, 2);
    },
    month + "-01",
  );
}
assert.deepEqual(failures, []);
