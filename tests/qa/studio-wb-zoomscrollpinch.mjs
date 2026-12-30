import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
process.env.WB_MOBILE = "1";
const leftward = !!process.env.STUDIO_SCROLL_LEFT;
const handle = !!process.env.STUDIO_SCROLL_HANDLE;
const midway = !!process.env.STUDIO_SCROLL_MID;
const reverse = !!process.env.STUDIO_SCROLL_RESTORE;
const sign = leftward ? -1 : 1;
const failed = [];
if (!process.env.WB_ENGINE || process.env.WB_ENGINE === "chromium")
  for (const auto of [false, true])
    await studio(
      (p) => {
        Object.assign(p.rootTasks[0], {
          owner: "p2",
          start: handle
            ? "2027-01-04"
            : auto !== leftward
              ? "2027-01-04"
              : "2027-01-28",
        });
        p.studio = { order: [..."abcd"], batches: [["a"]], fixed: [] };
      },
      async ({ page, row, btn, dialog, read }) => {
        await page.setViewportSize({ width: 540, height: 844 });
        await row("c").locator(".studioRank").press("ArrowDown");
        const view = dialog.locator(".studioView");
        if (auto === leftward)
          await view.evaluate((e) => (e.scrollLeft = e.scrollWidth));
        const rect = await row("a")
            .locator(handle ? ".studioHandle" : ".studioBar")
            .boundingBox(),
          v = await view.boundingBox();
        const y = rect.y + rect.height / 2;
        const cdp = await page.context().newCDPSession(page);
        const send = async (phase, ...touchPoints) => {
          await cdp.send("Input.dispatchTouchEvent", {
            type: "touch" + phase,
            touchPoints,
          });
          await page.evaluate(
            () =>
              new Promise((r) =>
                requestAnimationFrame(() => requestAnimationFrame(r)),
              ),
          );
        };
        const left = await view
          .locator(".studioLabelHead")
          .first()
          .evaluate((e) => e.getBoundingClientRect().right);
        const first = { id: 1, x: leftward ? left + 7 : v.x + v.width - 14, y };
        const second = { id: 2, x: first.x - sign * 112, y };
        const pivot = (first.x + second.x) / 2;
        const snap = () =>
          view.evaluate((e, x) => {
            const ruler = e.querySelector("[data-axis-ruler]");
            return {
              ...ruler.dataset,
              scroll: e.scrollLeft,
              under: document
                .elementFromPoint(x, ruler.getBoundingClientRect().bottom - 12)
                ?.closest("[data-studio-day]")?.dataset.studioDay,
            };
          }, pivot);
        await send("Start", { ...first, x: rect.x + rect.width / 2 });
        await send("Move", first);
        await page.waitForFunction(
          ({ leftward, midway, auto }) => {
            const e = document.querySelector(".studioView");
            if (midway && auto)
              return leftward ? e.scrollLeft < 245 : e.scrollLeft > 170;
            return leftward
              ? e.scrollLeft < 1
              : e.scrollLeft > 0 &&
                  e.scrollWidth - e.scrollLeft - e.clientWidth < 1;
          },
          { leftward, midway, auto },
        );
        const before = await snap();
        await send("Start", first, second);
        const joined = await snap();
        await send("Move", first, { ...second, x: second.x - sign * 88 });
        const zoomed = await snap();
        if (reverse) await send("Move", first, second);
        await send("End");
        const after = await snap();
        console.log({ leftward, handle, auto, before, joined, zoomed, after });
        if (
          !joined.under ||
          joined.under !== zoomed.under ||
          joined.under !== after.under ||
          (joined.first === zoomed.first && joined.last === zoomed.last)
        )
          failed.push(auto);
        if (reverse) {
          assert.equal(after.first, joined.first);
          assert.equal(after.last, joined.last);
          assert.equal(after.scroll, joined.scroll);
        }
        await btn("撤销").click();
        assert.ok(await btn("预览更改").isDisabled());
        assert.equal((await read()).revision, 2);
      },
    );
assert.deepEqual(failed, []);
