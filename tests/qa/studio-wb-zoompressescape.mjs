import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const mobile = process.env.WB_MOBILE === "1";
const pick = !!process.env.STUDIO_PRESS_PICK;
const results = [];
for (const mode of ["escape", "drag", "click"])
  await studio(
    (p) => {
      p.from = "2027-01-04";
      p.studio = { order: [..."abcd"], batches: [], fixed: [] };
    },
    async ({ page, row, btn, dialog, read }) => {
      if (!pick) {
        await btn("连依赖").click();
        await row("a").locator(".studioName").click();
      }
      const dest = row("c").locator(pick ? ".studioPick" : ".studioName");
      const r = await dest.boundingBox();
      const pt = { x: r.x + r.width / 2, y: r.y + r.height / 2, id: 1 };
      const dev = mobile ? await page.context().newCDPSession(page) : null;
      const send = (type, d = 0) =>
        dev.send("Input.dispatchTouchEvent", {
          type: "touch" + type,
          touchPoints: type === "End" ? [] : [{ ...pt, x: pt.x + d }],
        });
      if (mobile) await send("Start");
      else {
        await page.mouse.move(pt.x, pt.y);
        await page.mouse.down();
      }
      if (mode === "drag") {
        if (mobile) await send("Move", 10);
        else await page.mouse.move(pt.x + 10, pt.y);
      }
      if (mode !== "click") await page.keyboard.press("Escape");
      const state = async () => ({
        pick: await dialog.getByLabel("搜索负责人").isVisible(),
        changed: await btn("预览更改").isEnabled(),
        source: await dialog.getByText(/已选前置/).isVisible(),
      });
      const before = await state();
      if (mobile) await send("End");
      else await page.mouse.up();
      await page.evaluate(
        () =>
          new Promise((r) =>
            requestAnimationFrame(() => requestAnimationFrame(r)),
          ),
      );
      const after = await state();
      console.log({ mode, mobile, before, after });
      if (after.changed) {
        await btn("预览更改").click();
        await btn("确认保存").click();
        await page
          .locator(".impactActions")
          .getByRole("button", { name: "保留风险并保存", exact: true })
          .click();
        await dialog.waitFor({ state: "hidden" });
        assert.equal(
          (await read()).data.projects[0].rootTasks[2].predecessors[0].id,
          "a",
        );
      } else assert.equal((await read()).revision, 2);
      results.push(pick ? after.pick : after.changed);
    },
  );
assert.deepEqual(results, [false, false, true]);
