import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const results = [];
const mobile = process.env.WB_MOBILE === "1";
const destination = mobile ? "2027-01-06" : "2027-01-08";
const ghost = !!process.env.STUDIO_DRAGCLEAR_GHOST;
const valid = !!process.env.STUDIO_DRAGCLEAR_VALID;
const handle = !!process.env.STUDIO_DRAGCLEAR_HANDLE;
for (const mode of [
  "during",
  ...(!valid && (!ghost || handle) ? ["before"] : []),
  "normal",
])
  await studio(
    (p) => {
      p.from = "2027-01-04";
      p.to = "2027-01-15";
      Object.assign(p.rootTasks[3], {
        owner: "p0",
        start: ghost ? "" : "2027-01-05",
      });
      p.studio = { order: [..."abcd"], batches: [["d"]], fixed: [] };
    },
    async ({ page, dialog, row, btn, read }) => {
      const d = row("d");
      const el = d.locator(handle ? ".studioHandle" : ".studioBar");
      const field = dialog.getByLabel("批次起点");
      const action = btn(ghost ? "确认落位" : "整体平移");
      await d.locator(".studioName").click();
      const active = () =>
        page.evaluate(
          () =>
            document.activeElement.getAttribute("aria-label") ||
            document.activeElement.className ||
            document.activeElement.tagName,
        );
      if (mobile) await btn("日").click();
      if (ghost) await field.fill("2027-01-05");
      if (mode === "before" && !valid) await field.fill("");
      const start = await el.boundingBox(),
        target = await dialog
          .locator('[data-studio-day="' + destination + '"]')
          .boundingBox();
      const dev = mobile ? await page.context().newCDPSession(page) : null;
      const send = (type, x) =>
        dev.send("Input.dispatchTouchEvent", {
          type: "touch" + type,
          touchPoints:
            type === "End" ? [] : [{ x, y: start.y + start.height / 2, id: 1 }],
        });
      if (mobile) {
        if (mode === "during") await field.focus();
        await send("Start", start.x + start.width / 2);
        await send("Move", target.x + target.width / 2);
      } else {
        await page.mouse.move(
          start.x + start.width / 2,
          start.y + start.height / 2,
        );
        await page.mouse.down();
        await page.mouse.move(
          target.x + target.width / 2,
          start.y + start.height / 2,
          { steps: 4 },
        );
      }
      const dragging = () => dialog.locator("[data-gesture-active]").count();
      const seen = [];
      if (mode === "during") {
        await dialog.locator("[data-gesture-active]").first().waitFor();
        for (let i = 0; i < 12; i++) {
          seen.push(await active());
          if (seen.at(-1) === "批次起点") break;
          await page.keyboard.press("Tab");
        }
        console.log(seen);
        assert.equal(await active(), "批次起点");
        if (valid) {
          await page.keyboard.press("ArrowUp");
          assert.notEqual(await field.inputValue(), "2027-01-05");
        } else {
          await page.keyboard.press("Backspace");
          assert.equal(await field.inputValue(), "");
          assert.ok(await action.isDisabled());
        }
      }
      const held = [
        await dragging(),
        await field.inputValue(),
        await action.isEnabled(),
      ];
      if (mobile) await send("End");
      else await page.mouse.up();
      const after = await field.inputValue();
      const changed = await btn("预览更改").isEnabled();
      if (changed) {
        await btn("预览更改").click();
        await btn("确认保存").click();
        await dialog.waitFor({ state: "hidden" });
      }
      const latest = await read(),
        saved = latest.data.projects[0].rootTasks[3].start;
      console.log(
        JSON.stringify({
          mode,
          handle,
          ghost,
          valid,
          held,
          after,
          changed,
          saved,
          rev: latest.revision,
        }),
      );
      results.push(saved);
    },
  );
assert.deepEqual(results, [
  ...results.slice(0, -1).map(() => (ghost ? "" : "2027-01-05")),
  destination,
]);
