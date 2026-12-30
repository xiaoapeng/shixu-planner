import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
process.env.WB_MOBILE = "1";
const release = !!process.env.STUDIO_PIVOT_RELEASE;
const failed = [];
if (!process.env.WB_ENGINE || process.env.WB_ENGINE === "chromium")
  for (const width of process.env.STUDIO_PIVOT_SCAN
    ? [
        380, 389, 390, 391, 403, 414, 430, 459, 480, 510, 539, 568, 606, 620,
        654, 680,
      ]
    : [510, 390, 430, 620])
    await studio(
      (p) => {
        if (release) p.rootTasks[0].owner = "p2";
      },
      async ({ page, dialog, row, btn, read }) => {
        await page.setViewportSize({ width, height: 844 });
        await row("c").locator(".studioRank").press("ArrowDown");
        if (release) await row("a").locator(".studioName").click();
        const cdp = await page.context().newCDPSession(page);
        const axis = dialog.locator("[data-axis-ruler]");
        const wait = () =>
          page.evaluate(
            () =>
              new Promise((r) =>
                requestAnimationFrame(() => requestAnimationFrame(r)),
              ),
          );
        await wait();
        const { left, plot, y } = await axis.evaluate((el) => {
          const v = el.closest(".studioView"),
            label = v.querySelector(".studioLabelHead").offsetWidth,
            b = el.getBoundingClientRect();
          return {
            left: v.getBoundingClientRect().x + label,
            plot: v.clientWidth - label,
            y: b.bottom - 14,
          };
        });
        const nextColumns = Math.max(
          3,
          Math.round(Math.floor(plot / 34) / 1.5),
        );
        const offset = process.env.STUDIO_PIVOT_EDGE
            ? Math.round(plot / nextColumns)
            : Math.round(plot * 0.53),
          x = left + offset,
          scroll = 323 - offset;
        await dialog
          .locator(".studioView")
          .evaluate((el, n) => (el.scrollLeft = n), scroll);
        await wait();
        const state = async () => {
          await wait();
          return axis.evaluate((el, x) => {
            const cell = +el.dataset.cell,
              days = [...el.querySelectorAll("[data-studio-day]")];
            const d = days.find((e) => {
              const b = e.getBoundingClientRect();
              return b.left <= x && b.right > x;
            });
            return {
              first: el.dataset.first,
              last: el.dataset.last,
              scroll: el.closest(".studioView").scrollLeft,
              cell,
              under: d?.dataset.studioDay,
              hit: document
                .elementFromPoint(x, el.getBoundingClientRect().bottom - 14)
                ?.closest("[data-studio-day]")?.dataset.studioDay,
            };
          }, x);
        };
        const touch = async (type, radius) =>
          cdp.send("Input.dispatchTouchEvent", {
            type: "touch" + type,
            touchPoints: radius
              ? [-1, 1].map((dir, i) => ({ x: x + dir * radius, y, id: i + 1 }))
              : [],
          });
        const original = await state();
        assert.equal(original.under, "2027-01-14");
        await touch("Start", 30);
        await wait();
        await touch("Move", 37);
        await wait();
        await touch("Move", 45);
        const enlarged = await state();
        if (release) {
          await touch("End");
          await wait();
          await page.touchscreen.tap(x, y);
          const picked = await dialog.getByLabel("批次起点").inputValue();
          console.log({
            width,
            x,
            y,
            anchor: original.hit,
            hit: enlarged.hit,
            picked,
          });
          if (picked !== original.hit) failed.push([width, picked]);
        } else {
          await touch("Move", 30);
          await wait();
          await touch("End");
          const restored = await state();
          console.log({ width, plot, offset, original, enlarged, restored });
          if (
            enlarged.under !== original.under ||
            enlarged.hit !== original.hit ||
            restored.scroll !== original.scroll ||
            restored.first !== original.first ||
            restored.last !== original.last
          )
            failed.push([width, enlarged.under, restored.scroll]);
        }
        await btn("撤销").click();
        assert.ok(await btn("预览更改").isDisabled());
        assert.equal((await read()).revision, 2);
        await cdp.detach();
      },
    );
assert.deepEqual(failed, []);
