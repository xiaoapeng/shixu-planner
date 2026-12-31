import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
process.env.WB_MOBILE = "1";
const failures = [];
if (!process.env.WB_ENGINE || process.env.WB_ENGINE === "chromium")
  await studio(
    () => {},
    async ({ page, dialog, row, btn, read }) => {
      await row("c").locator(".studioRank").press("ArrowDown");
      const cdp = await page.context().newCDPSession(page);
      const wait = () =>
        page.evaluate(
          () =>
            new Promise((r) =>
              requestAnimationFrame(() => requestAnimationFrame(r)),
            ),
        );
      const send = async (phase, ...touchPoints) => {
        await cdp.send("Input.dispatchTouchEvent", {
          type: "touch" + phase,
          touchPoints,
        });
        await wait();
      };
      const view = dialog.locator(".studioView");
      for (const width of [540, 390, 680]) {
        await page.setViewportSize({ width, height: 844 });
        await wait();
        for (const rest of [false, true]) {
          await dialog.getByLabel("休息日").setChecked(rest);
          for (const sign of [1, -1]) {
            const { x, y, r } = await view.evaluate((e) => {
              const b = e
                  .querySelector(".studioLabelHead")
                  .getBoundingClientRect(),
                w = e.clientWidth - b.width;
              return {
                x: Math.round(b.right + w * 0.5),
                y:
                  e.querySelector("[data-axis-ruler]").getBoundingClientRect()
                    .bottom - 12,
                r: Math.floor(w / 8),
              };
            });
            const snap = () =>
              view.evaluate(
                (e, { x, y }) => ({
                  ...e.querySelector("[data-axis-ruler]").dataset,
                  scroll: e.scrollLeft,
                  day: document
                    .elementFromPoint(x, y)
                    ?.closest("[data-studio-day]")?.dataset.studioDay,
                }),
                { x, y },
              );
            const first = { id: 1, x: x + sign * r, y },
              second = { id: 2, x: x - sign * r, y };
            await view.evaluate(
              (e) =>
                (e.scrollLeft = Math.floor(
                  (e.scrollWidth - e.clientWidth) * 0.65,
                )),
            );
            await wait();
            const start = await snap();
            await send("Start", { ...first, x: x - sign * r * 2 });
            await send("Move", first);
            const slid = await snap();
            await send("Start", first, second);
            const joined = await snap();
            await send("Move", first, { ...second, x: x - sign * r * 3 });
            const large = await snap();
            await send("Move", first, second);
            await send("End");
            const back = await snap();
            console.log({
              width,
              rest,
              sign,
              start,
              slid,
              joined,
              large,
              back,
            });
            if (
              !joined.day ||
              large.day !== joined.day ||
              JSON.stringify(joined) !== JSON.stringify(back) ||
              start.first === slid.first
            )
              failures.push({ width, rest, sign });
          }
        }
      }
      await btn("撤销").click();
      assert.ok(await btn("预览更改").isDisabled());
      assert.equal((await read()).revision, 2);
    },
  );
assert.deepEqual(failures, []);
