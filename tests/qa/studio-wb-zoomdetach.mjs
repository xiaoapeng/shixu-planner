import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const external = !!process.env.STUDIO_DETACH_EXTERNAL;
const touch = !!process.env.STUDIO_DETACH_TOUCH;
if (touch) process.env.WB_MOBILE = "1";
const failed = [];
for (const day of ["29", "30"])
  await studio(
    (p, data) => {
      p.from = "2027-01-04";
      Object.assign(p.rootTasks[0], { start: "2027-01-28", owner: "p2" });
      if (external) {
        p.rootTasks[0].start = "";
        data.projects.push({
          ...p,
          id: "q",
          name: "外部",
          rootTasks: [{ ...p.rootTasks[0], id: "ext", start: "2027-01-29" }],
        });
      }
      p.studio = { order: [..."abcd"], batches: [["a"]], fixed: [] };
    },
    async ({ page, dialog, btn, row, read }) => {
      await page.setViewportSize({ width: touch ? 430 : 1700, height: 900 });
      if (external) {
        await row("a").locator(".studioName").click();
        await dialog.getByLabel("批次起点").fill("2027-01-28");
      } else await dialog.getByLabel("休息日").check();
      if (touch)
        await dialog
          .locator(".studioView")
          .evaluate((e) => (e.scrollLeft = e.scrollWidth));
      const bar = row("a").locator(".studioBar"),
        r = await bar.boundingBox(),
        t = await dialog
          .locator(
            '[data-studio-day="2027-01-' +
              (external ? (day === "29" ? "27" : "29") : day) +
              '"]',
          )
          .boundingBox();
      const frame = () =>
        page.evaluate(
          () =>
            new Promise((r) =>
              requestAnimationFrame(() => requestAnimationFrame(r)),
            ),
        );
      const cdp = touch ? await page.context().newCDPSession(page) : null;
      const send = (phase, x) =>
        cdp.send("Input.dispatchTouchEvent", {
          type: "touch" + phase,
          touchPoints:
            phase === "End" ? [] : [{ x, y: r.y + r.height / 2, id: 1 }],
        });
      if (touch) {
        await send("Start", r.x + r.width / 2);
        await send("Move", t.x + t.width / 2);
      } else {
        await page.mouse.move(r.x + r.width / 2, r.y + r.height / 2);
        await page.mouse.down();
        await page.mouse.move(t.x + t.width / 2, r.y + r.height / 2, {
          steps: 6,
        });
      }
      await frame();
      const detached = !(await bar.count());
      if (touch) await send("End");
      else await page.mouse.up();
      await frame();
      const enabled = await btn("预览更改").isEnabled();
      await btn("全局").click({ timeout: 2000 });
      await frame();
      const axis = await dialog
        .locator("[data-axis-ruler]")
        .evaluate((e) => ({ ...e.dataset }));
      console.log({ day, detached, enabled, axis });
      if (!enabled || axis.last !== "2027-03-31") {
        failed.push(day);
        return;
      }
      await btn("预览更改").click();
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
      const saved = (await read()).data.projects[0].rootTasks[0].start;
      console.log({ saved });
      assert.equal(
        saved,
        day === "29" ? (external ? "2027-01-27" : "2027-01-29") : "2027-02-01",
      );
    },
  );
assert.deepEqual(failed, []);
