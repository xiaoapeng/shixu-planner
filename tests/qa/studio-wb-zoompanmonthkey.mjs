import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const results = [];
const mobile = process.env.WB_MOBILE === "1";
const key = process.env.STUDIO_PANMONTH_KEY || "下月";
for (const branch of ["held", "release"])
  await studio(
    (p) => {
      p.from = "2027-01-04";
      p.rootTasks[1].owner = "p0";
      p.studio = { order: [..."abcd"], batches: [["b"]], fixed: [] };
    },
    async ({ page, dialog, row, btn, read }) => {
      const settle = () =>
        page.evaluate(
          () =>
            new Promise((r) =>
              requestAnimationFrame(() => requestAnimationFrame(r)),
            ),
        );
      const active = () =>
        page.evaluate(
          () =>
            document.activeElement.getAttribute("aria-label") ||
            document.activeElement.className ||
            document.activeElement.tagName,
        );
      const axis = dialog.locator("[data-axis-ruler]");
      const bounds = () =>
        axis.evaluate((el) => [el.dataset.first, el.dataset.last]);
      const field = dialog.getByLabel("批次起点");
      const rect = await dialog
        .locator('[data-studio-day="2027-01-04"]')
        .boundingBox();
      const x = rect.x + rect.width / 2,
        y = rect.y + rect.height / 2;
      const dev = mobile ? await page.context().newCDPSession(page) : null;
      const send = (type, delta = 0) =>
        dev.send("Input.dispatchTouchEvent", {
          type: "touch" + type,
          touchPoints: type === "End" ? [] : [{ x: x - delta, y, id: 1 }],
        });
      const release = () => (mobile ? send("End") : page.mouse.up());
      if (mobile) {
        await btn(key).focus();
        await send("Start");
        await send("Move", 40);
      } else {
        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move(x - 40, y, { steps: 4 });
      }
      await settle();
      const drag = await bounds();
      if (branch === "release") await release();
      const tab = [];
      for (let i = 0; i < 30; i++) {
        tab.push(await active());
        if (await btn(key).evaluate((e) => e === document.activeElement)) break;
        await page.keyboard.press("Shift+Tab");
      }
      console.log(tab);
      assert.ok(await btn(key).evaluate((e) => e === document.activeElement));
      await page.keyboard.press("Enter");
      await settle();
      const before = await bounds();
      if (mobile && branch === "held") await send("Move", 110);
      else await page.mouse.move(x - 110, y, { steps: 4 });
      if (branch === "held") await release();
      await settle();
      const after = await bounds(),
        month = await dialog.getByLabel("排期月份").inputValue();
      if (process.env.STUDIO_PANMONTH_TWICE) {
        assert.ok(await btn(key).evaluate((e) => e === document.activeElement));
        await page.keyboard.press("Enter");
        await settle();
      }
      const final = await bounds();
      await row("b").locator(".studioName").click();
      const start = await field.inputValue();
      await btn("确认落位").click();
      await btn("预览更改").click();
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
      const latest = await read(),
        saved = latest.data.projects[0].rootTasks[1].start;
      console.log(
        JSON.stringify({
          branch,
          drag,
          before,
          after,
          month,
          final,
          start,
          saved,
          rev: latest.revision,
        }),
      );
      results.push([before, after, month, final, start, saved]);
    },
  );
assert.deepEqual(results[0], results[1]);
