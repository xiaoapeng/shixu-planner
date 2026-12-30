import { mock } from "node:test";
import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
import { schedule } from "../../src/domain/plan.ts";
const cross = process.env.STUDIO_DRAG_CROSS === "1";
const [mon, tue, wed, thu] = cross
  ? ["2027-01-29", "2027-02-01", "2027-02-02", "2027-02-03"]
  : ["2027-01-04", "2027-01-05", "2027-01-06", "2027-01-07"];
const midnight = process.env.STUDIO_DRAG_DAY === "1";
const stamp = Date.parse(mon + "T23:59:55+08:00");
for (const when of ["before", "during", "after"])
  for (const calendar of [false, true])
    for (const ghost of [false, true]) {
      if (midnight) mock.timers.enable({ apis: ["Date"], now: stamp });
      try {
        await studio(
          (p, data) => {
            p.from = mon;
            Object.assign(p.rootTasks[0], {
              owner: "p2",
              start: ghost ? "" : mon,
              days: 0.45,
            });
            Object.assign(p.rootTasks[1], {
              owner: "p2",
              start: ghost ? "" : tue,
              days: 0.35,
            });
            p.studio = { order: [..."abcd"], batches: [["a", "b"]], fixed: [] };
            data.projects.push({
              ...p,
              id: "q",
              name: "外部",
              studio: undefined,
              rootTasks: [
                {
                  ...p.rootTasks[3],
                  id: "ext",
                  owner: "p2",
                  start: tue,
                  days: 0.3,
                  rate: 0.3,
                },
              ],
            });
          },
          async ({
            page,
            row,
            btn,
            dialog,
            read,
            save,
            rebase,
            openStudio,
            order,
          }) => {
            if (midnight) await page.clock.setFixedTime(new Date(stamp));
            await row("c").locator(".studioRank").press("ArrowDown");
            await row("a").locator(".studioName").click();
            if (cross) {
              await btn("全局").click();
              await btn("日").click();
              await dialog.locator('[data-studio-day="' + tue + '"]').waitFor();
            }
            const box = await row("a").locator(".studioBar").boundingBox();
            const width = (
              await dialog
                .locator('[data-studio-day="' + mon + '"]')
                .boundingBox()
            ).width;
            const x = box.x + width / 2,
              y = box.y + box.height / 2;
            const change = async () => {
              const data = (await read()).data;
              if (calendar) data.calendar[tue] = false;
              data.projects[1].rootTasks[0].days =
                data.projects[1].rootTasks[0].rate = 0.61;
              await save(data);
              if (midnight) {
                mock.timers.setTime(stamp + 15000);
                await page.clock.setFixedTime(new Date(Date.now()));
              }
              await page.evaluate(() =>
                window.dispatchEvent(new Event("focus")),
              );
              await btn("核对新版本").waitFor();
            };
            await page.mouse.move(x, y);
            await page.mouse.down();
            if (when === "before") await change();
            await page.mouse.move(x + width, y, { steps: 4 });
            if (when === "during") await change();
            await page.mouse.up();
            if (when === "after") await change();
            await rebase();
            const protectedMove = midnight && when === "after" && !ghost;
            if (protectedMove) {
              assert.match(await dialog.innerText(), /第 2 步未完成.*历史投入/);
              await page.keyboard.press("Escape");
              await btn("撤销").click();
              await rebase();
            }
            assert.deepEqual(await order(), [..."abdc"]);
            await btn("预览更改").click();
            const preview = await dialog
              .locator(".studioPanelBody")
              .innerText();
            console.log({ when, calendar, ghost, preview });
            await btn("确认保存").click();
            await dialog.waitFor({ state: "hidden" });
            await page.reload();
            await openStudio();
            await row("a").waitFor();
            const latest = await read();
            assert.equal(latest.revision, 4);
            const [a, b] = latest.data.projects[0].rootTasks;
            assert.equal(latest.data.projects[1].rootTasks[0].days, 0.61);
            if (when !== "after" || protectedMove)
              assert.deepEqual(
                [a.start, b.start],
                ghost ? ["", ""] : [mon, tue],
              );
            else {
              assert.equal(a.start, calendar ? wed : tue);
              assert.equal(b.start, calendar ? thu : wed);
              if (ghost)
                assert.deepEqual(
                  schedule(a, latest.data.calendar).slots.map((s) => s.load),
                  [0.39, 0.06],
                );
            }
          },
          midnight ? mon : undefined,
        );
      } finally {
        if (midnight) mock.timers.reset();
      }
    }
