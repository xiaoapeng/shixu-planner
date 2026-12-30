import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const failures = [];
for (const control of ["studioHandle", "studioBar"])
  for (const width of [1280, 1024, 880])
    await studio(
      (p) => {
        p.from = "2027-01-04";
        p.to = "2027-01-08";
        Object.assign(p.rootTasks[0], { owner: "p2", start: p.from });
        p.studio = { order: [..."abcd"], batches: [["a"]], fixed: [] };
      },
      async ({ row, page, dialog, btn, read, openStudio }) => {
        const day = "2027-01-08";
        await btn("全局").click();
        const wait = () =>
          page.evaluate(
            () =>
              new Promise((r) =>
                requestAnimationFrame(() => requestAnimationFrame(r)),
              ),
          );
        await wait();
        const src = await row("a")
          .locator("." + control)
          .boundingBox();
        const y = src.y + src.height / 2;
        await page.mouse.move(src.x + src.width / 2, y);
        await page.mouse.down();
        await page.mouse.move(655, y, { steps: 5 });
        await wait();
        await page.setViewportSize({ width, height: 800 });
        await wait();
        if (!(await dialog.locator("[data-gesture-active]").count())) {
          await page.mouse.up();
          console.log({ control, width, cancelled: true });
          assert.ok(await btn("预览更改").isDisabled());
          assert.equal((await read()).revision, 2);
          return;
        }
        const column = await dialog
          .locator('[data-studio-day="' + day + '"]')
          .boundingBox();
        const x = column.x + column.width / 2;
        await page.mouse.move(x, y, { steps: 4 });
        await wait();
        await page.mouse.up();
        await wait();
        const changed = await btn("预览更改").isEnabled();
        if (!changed) {
          assert.notEqual(width, 1280);
          console.log({ control, width, changed });
          return;
        }
        await btn("预览更改").click();
        await btn("确认保存").click();
        await dialog.waitFor({ state: "hidden" });
        await page.reload();
        await openStudio();
        await row("a").waitFor();
        const latest = await read();
        const saved = latest.data.projects[0].rootTasks[0].start;
        console.log({ width, control, x, day, saved });
        if (day !== saved) failures.push([width, control, saved]);
      },
    );
assert.deepEqual(failures, []);
