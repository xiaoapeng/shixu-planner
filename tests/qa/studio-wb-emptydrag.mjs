import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const start = "2027-01-04";
for (const folded of [false, true])
  for (const cleared of [true, false])
    await studio(
      (p, data) => {
        p.from = start;
        Object.assign(p.rootTasks[0], { owner: "p2", start });
        Object.assign(p.rootTasks[1], { owner: "p2", start: "2027-01-05" });
        data.projects.push({
          ...p,
          id: "q",
          name: "外部",
          rootTasks: [
            {
              ...p.rootTasks[3],
              id: "ext",
              owner: "p2",
              start: "2027-01-06",
              days: 0.25,
              rate: 0.25,
            },
          ],
        });
        p.studio = { order: [..."abcd"], batches: [["a", "b"]], fixed: [] };
      },
      async ({ page, row, btn, dialog, read }) => {
        const before = await read();
        await row("b").locator(".studioName").click();
        const field = dialog.getByLabel("批次起点");
        await field.fill("");
        if (folded) await btn("折叠A批").click();
        assert.equal(await field.inputValue(), "");
        if (!cleared) await field.fill(start);
        const bar = row(folded ? "a" : "b").locator(".studioBar");
        const box = await bar.boundingBox(),
          step = (
            await dialog
              .locator('[data-studio-day="' + start + '"]')
              .boundingBox()
          ).width;
        const x = box.x + step / 2,
          y = box.y + box.height / 2;
        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move(x + step, y, { steps: 6 });
        await page.mouse.up();
        const dirty = await btn("预览更改").isEnabled();
        console.log({
          folded,
          cleared,
          dirty,
          field: await field.inputValue(),
        });
        assert.equal(dirty, !cleared);
        if (cleared) {
          assert.equal(await field.inputValue(), "");
          assert.equal((await read()).revision, before.revision);
          return;
        }
        await btn("预览更改").click();
        await btn("确认保存").click();
        await dialog.waitFor({ state: "hidden" });
        const after = await read();
        assert.deepEqual(after.data.projects[1], before.data.projects[1]);
        assert.deepEqual(
          after.data.projects[0].rootTasks.slice(0, 2).map((t) => t.start),
          ["2027-01-05", "2027-01-06"],
        );
      },
    );
