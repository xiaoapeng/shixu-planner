import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const handle = !!process.env.STUDIO_AUTO_HANDLE;
const reverse = !!process.env.STUDIO_AUTO_REVERSE;
const failures = [];
for (const touch of [false, true]) {
  if (touch && process.env.WB_ENGINE && process.env.WB_ENGINE !== "chromium")
    continue;
  process.env.WB_MOBILE = touch ? "1" : "0";
  for (const rest of [false, true])
    await studio(
      (p, data) => {
        data.calendar = { "2027-01-30": true, "2027-02-01": false };
        Object.assign(p.rootTasks[0], { owner: "p2", start: "2027-01-04" });
        p.studio = { order: [..."abcd"], batches: [["a"]], fixed: [] };
      },
      async ({ page, row, dialog, btn, read }) => {
        await page.setViewportSize({ width: 540, height: 844 });
        await row("c").locator(".studioRank").press("ArrowDown");
        await dialog.getByLabel("休息日").setChecked(rest);
        const view = dialog.locator(".studioView");
        const bar = row("a").locator(handle ? ".studioHandle" : ".studioBar"),
          axis = dialog.locator("[data-axis-ruler]");
        const r = await bar.boundingBox(),
          v = await view.boundingBox();
        const start = r.x + r.width / 2,
          x = v.x + v.width - 14,
          y = r.y + r.height / 2;
        const cdp = touch ? await page.context().newCDPSession(page) : null;
        const send = (phase, x) =>
          cdp.send("Input.dispatchTouchEvent", {
            type: "touch" + phase,
            touchPoints: phase === "End" ? [] : [{ id: 1, x, y }],
          });
        if (touch) {
          await send("Start", start);
          await send("Move", x);
        } else {
          await page.mouse.move(start, y);
          await page.mouse.down();
          await page.mouse.move(x, y, { steps: 5 });
        }
        await page.waitForFunction(
          () => {
            const v = document.querySelector(".studioView");
            return (
              v.scrollLeft > 0 &&
              v.scrollWidth - v.scrollLeft - v.clientWidth < 1
            );
          },
          null,
          { timeout: 7000 },
        );
        await page.evaluate(
          () =>
            new Promise((r) =>
              requestAnimationFrame(() => requestAnimationFrame(r)),
            ),
        );
        const hit = await axis.evaluate(
          (el, x) =>
            document
              .elementFromPoint(x, el.getBoundingClientRect().bottom - 13)
              ?.closest("[data-studio-day]")?.dataset.studioDay,
          x,
        );
        const preview = await row("a")
          .locator(".studioBar,.studioOutside")
          .first()
          .innerText();
        if (rest) assert.match(preview, /2\/2/);
        if (reverse) {
          const left = await view
            .locator(".studioLabelHead")
            .first()
            .evaluate((el) => el.getBoundingClientRect().right + 7);
          if (touch) await send("Move", left);
          else await page.mouse.move(left, y, { steps: 3 });
          await page.waitForFunction(
            () => document.querySelector(".studioView").scrollLeft < 1,
            null,
            { timeout: 7000 },
          );
          await row("a").locator(".studioBar").waitFor();
        }
        if (touch) await send("End");
        else await page.mouse.up();
        await btn("预览更改").click();
        await btn("确认保存").click();
        await dialog.waitFor({ state: "hidden" });
        const p = (await read()).data.projects[0];
        const saved = p.rootTasks[0].start;
        console.log({ handle, reverse, rest, touch, hit, preview, saved });
        assert.deepEqual(p.studio.order, [..."abdc"]);
        if (
          hit !== (rest ? "2027-01-31" : "2027-01-30") ||
          saved !==
            (reverse ? "2027-01-01" : rest ? "2027-02-02" : "2027-01-30")
        )
          failures.push({ rest, touch, hit, saved });
      },
    );
}
assert.deepEqual(failures, []);
