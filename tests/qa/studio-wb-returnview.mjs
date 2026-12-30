import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const failures = [];
for (const count of [40, 240])
  await studio(
    (p) => {
      p.rootTasks.push(
        ...Array.from({ length: count }, (_, i) => ({
          ...p.rootTasks[0],
          id: "extra" + i,
          name: "额外" + i,
        })),
      );
    },
    async ({ row, dialog, page, read }) => {
      const initial = await read();
      await page.setViewportSize({ width: 1200, height: 700 });
      const trigger = row("a").locator(".studioOwner");
      await trigger.press("Enter");
      const input = dialog.getByLabel("搜索负责人");
      await input.fill("周宁");
      const board = dialog.locator(".studioView");
      const box = await board.boundingBox();
      await page.mouse.move(box.x + 190, box.y + 104);
      await page.mouse.wheel(0, 750);
      await page.waitForFunction(
        () => document.querySelector(".studioView").scrollTop > 200,
      );
      await input.press("Escape");
      await page.keyboard.press("Escape");
      await input.waitFor({ state: "hidden" });
      await page.evaluate(
        () =>
          new Promise((r) =>
            requestAnimationFrame(() => requestAnimationFrame(r)),
          ),
      );
      const current = await trigger.evaluate((el) => {
        const rect = el.getBoundingClientRect(),
          v = el.closest(".studioView"),
          top = v.querySelector(".studioHead").getBoundingClientRect().bottom;
        return {
          active: el === document.activeElement,
          visible:
            rect.top >= top &&
            el.contains(
              document.elementFromPoint(
                rect.x + rect.width / 2,
                rect.y + rect.height / 2,
              ),
            ),
          y: rect.top,
          top,
          scroll: v.scrollTop,
        };
      });
      console.log({ count, current });
      if (!current.visible || !current.active) failures.push(count);
      assert.equal((await read()).revision, initial.revision);
    },
  );
assert.deepEqual(failures, []);
