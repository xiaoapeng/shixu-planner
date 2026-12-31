import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";

const failed = [];
const cases = [];
const width = Number(process.env.STUDIO_ENTRY_WIDTH || 0);
for (const count of [199, 200, 264]) {
  await studio(
    (p) => {
      p.rootTasks = Array.from({ length: count }, (_, i) => ({
        ...p.rootTasks[0],
        id: i === 0 ? "a" : "r" + i,
        name: "任务" + i,
      }));
    },
    async ({ page, dialog, row, btn, read }) => {
      if (width) await page.setViewportSize({ width, height: 844 });
      const view = dialog.locator(".studioView");
      const input = dialog.getByLabel("搜索负责人");
      const pick = (i) => row("r" + i).locator(".studioPick");
      const frame = () =>
        page.evaluate(
          () =>
            new Promise((r) =>
              requestAnimationFrame(() => requestAnimationFrame(r)),
            ),
        );
      const current = () =>
        page.evaluate(() => {
          const active = document.activeElement;
          const rect = active.getBoundingClientRect();
          const board = document.querySelector(".studioView");
          const hit = document.elementFromPoint(
            rect.x + rect.width / 2,
            rect.y + rect.height / 2,
          );
          return {
            id: active.closest("[data-studio-task]")?.dataset.studioTask,
            control: active.className,
            visible: !!hit && active.contains(hit),
            scroll: board.scrollTop,
            left: board.scrollLeft,
          };
        });
      for (const via of ["Escape", "button"]) {
        for (const moves of [1, 2]) {
          await view.evaluate((e) => (e.scrollTop = 0));
          await frame();
          await pick(2).click();
          await input.waitFor();
          await row("r100").evaluate((e) =>
            e.scrollIntoView({ block: "center" }),
          );
          await frame();
          await pick(100).click({ modifiers: ["ControlOrMeta"] });
          await input.waitFor();
          assert.match(
            await dialog.locator(".studioSummary").innerText(),
            /选中 2 项/,
          );
          await pick(100).focus();
          for (let j = 0; j < moves; j++)
            await page.keyboard.press("ArrowDown");
          await frame();
          assert.equal((await current()).id, "r" + (100 + moves));
          await input.focus();
          await view.evaluate((e) => (e.scrollTop = 0));
          if (width) await view.evaluate((e) => (e.scrollLeft = 108));
          await frame();
          const left = (await current()).left;
          if (width) assert.equal(left, 108);
          const placeholder = await row("r100").evaluate((r) =>
            r.classList.contains("studioPlaceholder"),
          );
          if (via === "Escape") await page.keyboard.press("Escape");
          else await btn("关闭操作面板").click();
          await input.waitFor({ state: "hidden" });
          await frame();
          const after = await current();
          const result = { count, via, moves, placeholder, ...after };
          console.log(JSON.stringify(result));
          cases.push(result);
          if (
            after.id !== "r100" ||
            (width && Math.abs(after.left - left) > 1) ||
            !after.control.includes("studioPick") ||
            !after.visible
          )
            failed.push(result);
        }
      }
      assert.equal((await read()).revision, 2);
    },
  );
}
assert.equal(cases.length, 12);
assert.deepEqual(failed, []);
