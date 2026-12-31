import { schedule } from "../../src/domain/plan.ts";
import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
process.env.WB_MOBILE = "1";
const crossYear = process.env.STUDIO_GHOST_YEAR === "1";
const shift = (day) =>
  !crossYear
    ? "2027-01-" + day
    : new Date(Date.UTC(2029, 11, 31 + Number(day) - 4))
        .toISOString()
        .slice(0, 10);
const small = !!process.env.STUDIO_GHOST_PHONE;
const handle = !!process.env.STUDIO_GHOST_HANDLE;
const pick = !!process.env.STUDIO_GHOST_PICK;
const stale = !!process.env.STUDIO_GHOST_STALE;
const restore = stale || !!process.env.STUDIO_GHOST_RESTORE;
const escape = !!process.env.STUDIO_GHOST_ESCAPE;
const failed = [];
if (!process.env.WB_ENGINE || process.env.WB_ENGINE === "chromium")
  for (const extended of [false, true])
    await studio(
      (p) => {
        p.from = shift("04");
        p.to = small ? shift("06") : shift("08");
        p.rootTasks[0].owner = "p2";
        Object.assign(p.rootTasks[1], {
          start: small ? shift("04") : shift("05"),
          owner: "p0",
        });
        p.studio = { order: [..."abcd"], batches: [["a"], ["b"]], fixed: [] };
      },
      async ({ page, dialog, row, btn, read, openStudio, save, rebase }) => {
        await page.setViewportSize({
          width: small ? 390 : 1024,
          height: small ? 844 : 768,
        });
        await row("c").locator(".studioRank").press("ArrowDown");
        await row("a").locator(".studioName").click();
        await dialog
          .getByLabel("批次起点")
          .fill(
            small
              ? extended
                ? shift("07")
                : shift("06")
              : extended
                ? shift("22")
                : shift("08"),
          );
        const requested = await dialog.getByLabel("批次起点").inputValue();
        if (restore) {
          await btn("退出沉浸排期").click();
          await btn("保留并退出").click();
          await dialog.waitFor({ state: "hidden" });
          await page.reload();
          await openStudio();
          await row("a").locator(".studioName").click();
          assert.equal(
            await dialog.getByLabel("批次起点").inputValue(),
            requested,
          );
        }
        await btn("全局").click();
        const axis = dialog.locator("[data-axis-ruler]");
        const rect = await row(pick ? "d" : "b")
          .locator(
            pick ? ".studioPick" : handle ? ".studioHandle" : ".studioBar",
          )
          .boundingBox();
        const y = rect.y + rect.height / 2;
        const pt = async (day, id) => {
          const r = await dialog
            .locator('[data-studio-day="' + shift(day) + '"]')
            .boundingBox({ timeout: 1500 });
          return { x: r.x + r.width / 2, y, id };
        };
        const start =
            handle || pick
              ? { x: rect.x + rect.width / 2, y, id: 1 }
              : await pt(small ? "04" : "05", 1),
          first = await pt(
            small ? (extended ? "07" : "06") : extended ? "14" : "08",
            1,
          ),
          second = await pt(
            small ? (extended ? "05" : "04") : extended ? "12" : "06",
            2,
          );
        const pivot = (first.x + second.x) / 2;
        const state = () =>
          axis.evaluate(
            (e, x) => ({
              ...e.dataset,
              under: document
                .elementFromPoint(x, e.getBoundingClientRect().bottom - 10)
                ?.closest("[data-studio-day]")?.dataset.studioDay,
            }),
            pivot,
          );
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
        await send("Start", start);
        await send("Move", first);
        if (pick) {
          assert.equal(
            await row("d").locator(".studioPick").getAttribute("aria-pressed"),
            "true",
          );
          assert.equal(await dialog.locator(".studioBar.ghost").count(), 0);
        }
        const before = await state();
        let outside;
        if (stale) {
          if (crossYear) {
            await send("Start", first, second);
            await send("Move", first, {
              ...second,
              x: second.x - (first.x - second.x),
            });
            if (process.env.STUDIO_GHOST_THIRD)
              await send("Start", first, second, {
                id: 3,
                x: pivot,
                y: y - 20,
              });
          }
          const data = (await read()).data;
          outside = {
            ...data.projects[0],
            id: "other",
            name: "外部",
            studio: undefined,
            rootTasks: [
              {
                id: "ext",
                name: "值守",
                owner: "p2",
                start: requested,
                days: 0.65,
                rate: 0.65,
              },
            ],
          };
          delete outside.studio;
          data.projects.push(outside);
          await save(data);
          await page.evaluate(() => window.dispatchEvent(new Event("focus")));
          await btn("核对新版本").waitFor();
          assert.ok(await btn("预览更改").isDisabled());
          if (crossYear) await send("Move", first, second);
          else await send("Move", first);
          await send(process.env.STUDIO_GHOST_CANCEL ? "Cancel" : "End");
          await rebase();
          await row("a").locator(".studioName").click();
          assert.equal(
            await dialog.getByLabel("批次起点").inputValue(),
            requested,
          );
          assert.equal(
            await dialog.locator('.studioPick[aria-pressed="true"]').count(),
            0,
          );
        } else {
          await send("Start", first, second);
          const joined = await state();
          if (pick) {
            assert.equal(
              await dialog.locator('.studioPick[aria-pressed="true"]').count(),
              0,
            );
            assert.equal(await row("a").locator(".studioBar.ghost").count(), 1);
          }
          await send("Move", first, {
            ...second,
            x: second.x - (first.x - second.x),
          });
          // A three-column phone view is already at the lower limit.
          // Require a real scale change elsewhere, even under a busy renderer.
          const scalable = !small || extended;
          const changedSince = (frame) =>
            dialog
              .locator(
                `[data-axis-ruler][data-cell]:not([data-cell="${frame.cell}"])`,
              )
              .waitFor({ timeout: 2000 });
          if (scalable) await changedSince(joined);
          const zoom = await state();
          if (scalable) assert.ok(Number(zoom.cell) > Number(joined.cell));
          else assert.deepEqual(zoom, joined);
          if (escape) {
            await page.keyboard.press("Escape");
            assert.equal(await btn("继续编辑").isVisible(), false);
            assert.equal(await dialog.isVisible(), true);
          }
          await send("Move", first, second);
          if (scalable && !escape) await changedSince(zoom);
          const back = await state();
          assert.deepEqual(back, escape ? zoom : before);
          if (process.env.STUDIO_GHOST_THIRD) {
            const third = { id: 3, x: pivot, y: y - 20 };
            await send("Start", first, second, third);
            await send(
              "Move",
              first,
              { ...second, x: second.x - (first.x - second.x) },
              { ...third, y: y - 36 },
            );
            assert.deepEqual(await state(), back);
          }
          await send(process.env.STUDIO_GHOST_CANCEL ? "Cancel" : "End");
          const end = await state();
          console.log({ handle, extended, before, joined, zoom, back, end });
          assert.ok(before.under);
          assert.equal(
            await dialog.getByLabel("批次起点").inputValue(),
            requested,
          );
          assert.deepEqual(joined, before);
          assert.deepEqual(end, escape ? zoom : before);
          if ([joined, zoom, back, end].some((s) => s.under !== before.under))
            failed.push(extended);
        }
        const closeDetails = btn("关闭特性详情");
        if (await closeDetails.isVisible()) await closeDetails.tap();
        await row("b").locator(".studioName").tap();
        await btn("全局").click();
        assert.equal((await state()).last, small ? shift("06") : shift("08"));
        await btn("撤销").click();
        assert.ok(await btn("预览更改").isDisabled());
        assert.equal((await read()).revision, stale ? 3 : 2);
        if (restore) {
          await btn("重做").click();
          await row("a").locator(".studioName").click();
          assert.equal(
            await dialog.getByLabel("批次起点").inputValue(),
            requested,
          );
          await btn("确认落位").click();
          await btn("预览更改").click();
          await btn("确认保存").click();
          await dialog.waitFor({ state: "hidden" });
          const latest = await read();
          assert.equal(latest.revision, stale ? 4 : 3);
          if (stale) {
            assert.deepEqual(latest.data.projects[1], outside);
            assert.deepEqual(
              schedule(
                latest.data.projects[0].rootTasks[0],
                latest.data.calendar,
              ).slots.map((s) => s.load),
              [0.35, 0.65],
            );
          }
          assert.deepEqual(latest.data.projects[0].studio.order, [..."abdc"]);
          assert.deepEqual(
            latest.data.projects[0].rootTasks.map((t) => t.start),
            [requested, small ? shift("04") : shift("05"), "", ""],
          );
        }
      },
      shift("04"),
    );
assert.deepEqual(failed, []);
