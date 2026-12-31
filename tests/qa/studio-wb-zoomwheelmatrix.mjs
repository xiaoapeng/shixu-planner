import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const narrow = process.env.STUDIO_WHEEL_NARROW === "1";
const large = narrow || !!process.env.STUDIO_WHEEL_GRID;
const widths = narrow
  ? [320, 350, 375]
  : large
    ? [
        320, 350, 375, 389, 390, 414, 430, 510, 540, 620, 680, 681, 720, 768,
        844, 920, 921, 980, 1024, 1166, 1181, 1280, 1440, 1920,
      ]
    : [390, 510, 880, 1280, 1440];
const failures = [];
await studio(
  (p, data) => {
    p.rootTasks[0].owner = "p2";
    p.from = "2027-01-01";
    data.calendar = {
      "2027-01-01": false,
      "2027-01-09": true,
      "2027-01-29": false,
      "2027-01-30": true,
    };
  },
  async ({ dialog, page, row, btn, read }) => {
    const initial = await read();
    const axis = dialog.locator("[data-axis-ruler]"),
      view = dialog.locator(".studioView");
    const wait = () =>
      page.evaluate(
        () =>
          new Promise((r) =>
            requestAnimationFrame(() => requestAnimationFrame(r)),
          ),
      );
    const start = dialog.getByLabel("批次起点");
    await row("a").locator(".studioName").click();
    await start.fill("2027-01-30");
    const at = async (x) =>
      axis.evaluate((el, x) => {
        const d = [...el.querySelectorAll("[data-studio-day]")].find((e) => {
          const r = e.getBoundingClientRect();
          return r.left <= x && x < r.right;
        });
        return {
          date: d?.dataset.studioDay,
          edge:
            d &&
            Math.min(
              x - d.getBoundingClientRect().left,
              d.getBoundingClientRect().right - x,
            ),
          hit: document
            .elementFromPoint(
              x,
              Math.floor(el.getBoundingClientRect().bottom - 13),
            )
            ?.closest("[data-studio-day]")?.dataset.studioDay,
          first: el.dataset.first,
          last: el.dataset.last,
          cell: +el.dataset.cell,
        };
      }, x);
    let n = 0,
      skipped = 0;
    for (const width of widths) {
      await page.setViewportSize({ width, height: 844 });
      await wait();
      for (const rest of large || width === 1440 ? [false, true] : [false]) {
        await dialog.getByLabel("休息日").setChecked(rest);
        await wait();
        for (const position of large ? [0, 0.37, 0.72, 1] : [0.72]) {
          for (const ratio of narrow
            ? [0.04, 0.5, 0.95]
            : large
              ? [0.04, 0.17, 0.33, 0.48, 0.58, 0.71, 0.84, 0.95]
              : [0.17, 0.33, 0.58, 0.71, 0.84]) {
            if (
              (await at(0)).first !== "2027-01-01" ||
              (await at(0)).last !== "2027-01-31"
            ) {
              // Navigation preserves the custom wheel scale. Leave it via
              // the full range first so each case starts at a natural month.
              await btn("全局").click();
              await btn("下月").click();
              const month = dialog.getByLabel("排期月份");
              if ((await month.inputValue()) !== "2027-01")
                await month.fill("2027-01");
              await wait();
            }
            const rect = await view.evaluate((el, p) => {
              const max = el.scrollWidth - el.clientWidth;
              el.scrollLeft = Math.round(max * p);
              const label = el.querySelector(".studioLabelHead").offsetWidth;
              const axis = el
                .querySelector("[data-axis-ruler]")
                .getBoundingClientRect();
              return {
                left: el.getBoundingClientRect().left + label,
                plot: el.clientWidth - label,
                scroll: el.scrollLeft,
                max,
                y: axis.bottom - 13,
              };
            }, position);
            if (rect.max === 0 && position !== 0 && large) continue;
            await wait();
            const x = Math.round(rect.left + ratio * rect.plot),
              y = Math.floor(rect.y);
            const before = await at(x);
            assert.ok(before.date);
            if (!narrow && Math.floor(rect.plot / before.cell) < 4) {
              skipped++;
              continue;
            }
            await page.mouse.move(x, y);
            await page.mouse.wheel(0, narrow ? 90 : -90);
            await page.waitForFunction(
              () => {
                const el = document.querySelector("[data-axis-ruler]");
                return (
                  el.dataset.first !== "2027-01-01" ||
                  el.dataset.last !== "2027-01-31"
                );
              },
              null,
              { timeout: 3000 },
            );
            await wait();
            const after = await at(x);
            n++;
            // The browser dispatches clicks according to hit testing. Report
            // fractional geometry separately and bound the discrepancy.
            for (const state of narrow && !after.hit
              ? [before]
              : [before, after]) {
              assert.ok(state.hit);
              if (state.hit !== state.date)
                assert.ok(state.edge < 1, JSON.stringify(state));
            }
            if (narrow && !after.hit) {
              const [from, to] = await axis.evaluate((el, x) => {
                const interval = document
                  .elementFromPoint(
                    x,
                    Math.floor(el.getBoundingClientRect().bottom - 13),
                  )
                  ?.closest("[data-studio-zoom]");
                return [
                  interval?.dataset.studioZoom,
                  interval?.dataset.intervalEnd,
                ];
              }, x);
              assert.ok(
                from <= before.hit && to >= before.hit,
                JSON.stringify({ width, x, from, to, before }),
              );
            } else if (before.hit !== after.hit) {
              const f = {
                width,
                rest,
                position,
                ratio,
                x,
                rect,
                before,
                after,
              };
              if (failures.length < 4) console.log(JSON.stringify(f));
              failures.push(f);
            }
            assert.equal(await start.inputValue(), "2027-01-30");
          }
        }
      }
      console.log({ width, n, skipped, failures: failures.length });
    }
    assert.equal((await read()).revision, initial.revision);
    assert.ok(await btn("预览更改").isDisabled());
    assert.ok(
      n >= (narrow ? 72 : large ? 256 : 10),
      JSON.stringify({ n, skipped }),
    );
    assert.equal(failures.length, 0);
  },
);
