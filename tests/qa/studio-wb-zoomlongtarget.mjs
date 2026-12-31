import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const end = !!process.env.STUDIO_LONG_END;
const failures = [];
for (const width of [320, 390, 430])
  await studio(
    (p) => {
      p.from = end ? "2099-10-01" : "2027-01-01";
      p.to = end ? "2099-12-31" : "2027-03-31";
      if (process.env.STUDIO_LONG_SCROLL) {
        for (let i = 0; i < 220; i++)
          p.rootTasks.push({
            ...p.rootTasks[3],
            id: "extra" + i,
            name: "追加" + i,
          });
      }
      Object.assign(p.rootTasks[1], {
        owner: "p0",
        start: end ? "2099-10-15" : "2027-01-04",
        days: 56,
      });
    },
    async ({ page, dialog, btn, row, read }) => {
      await page.setViewportSize({ width, height: 844 });
      await dialog.getByLabel("休息日").setChecked(true);
      await btn("全局").click();
      const bar = row("b").locator(".studioBar");
      const click = await bar.evaluate((el, end) => {
        const box = el.getBoundingClientRect();
        const axis = document.querySelector("[data-axis-ruler]");
        const x = end
          ? Math.round(box.right - 1)
          : Math.round(
              axis.getBoundingClientRect().left +
                45.5 * Number(axis.dataset.cell),
            );
        const day = end ? "2099-12-31" : "2027-02-15";
        return { day, x, y: box.y + box.height / 2, cell: axis.dataset.cell };
      }, end);
      if (process.env.WB_MOBILE === "1")
        await page.touchscreen.tap(click.x, click.y);
      else await page.mouse.click(click.x, click.y);
      await dialog
        .locator("[data-studio-day]")
        .first()
        .waitFor({ timeout: 2500 });
      await page.evaluate(
        () =>
          new Promise((r) =>
            requestAnimationFrame(() =>
              requestAnimationFrame(() => requestAnimationFrame(r)),
            ),
          ),
      );
      const data = await dialog.evaluate((el, day) => {
        const dates = [...el.querySelectorAll("[data-studio-day]")];
        const visible = dates
          .filter((b) => {
            const r = b.getBoundingClientRect();
            return b.contains(
              document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2),
            );
          })
          .map((b) => b.dataset.studioDay);
        return {
          day,
          days: dates.map((b) => b.dataset.studioDay),
          visible,
          focus: document.activeElement.className,
        };
      }, click.day);
      console.log(JSON.stringify({ width, click, data }));
      if (!data.visible.includes(click.day)) failures.push(width);
      assert.equal((await read()).revision, 2);
    },
    end ? "2099-10-01" : "2026-12-30",
  );
assert.deepEqual(failures, []);
