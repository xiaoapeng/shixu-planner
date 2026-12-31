import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
import { schedule } from "../../src/domain/plan.ts";
const first = process.env.STUDIO_DRAG_FIRST === "1";
const n = Number(process.env.STUDIO_DRAG_ROWS || 205);
for (const kind of ["studioHandle", "studioBar"])
  for (const mode of ["vertical", "zoom", "horizontal"])
    await studio(
      (p, data) => {
        const [a, b] = p.rootTasks;
        Object.assign(a, {
          start: first ? "" : "2027-01-26",
          owner: "p2",
          days: 0.75,
          rate: 1,
        });
        for (let i = 4; i < n; i++)
          p.rootTasks.push({ ...b, id: "t" + i, name: "任务" + i });
        p.studio = {
          order: p.rootTasks.map((t) => t.id),
          batches: [["a"]],
          fixed: [],
        };
        data.projects.push({
          ...p,
          id: "q",
          name: "其他",
          studio: undefined,
          rootTasks: [
            {
              ...b,
              id: "ext",
              owner: "p2",
              start: "2027-01-29",
              days: 0.94,
              profile: [0.61, 0.33],
            },
          ],
        });
      },
      async ({ dialog, page, row, btn, read }) => {
        page.setDefaultTimeout(7500);
        await page.setViewportSize({ width: 930, height: 760 });
        await row("c").locator(".studioRank").press("ArrowDown");
        await row("a").locator(".studioName").click();
        if (first) await dialog.getByLabel("批次起点").fill("2027-01-26");
        const view = dialog.locator(".studioView");
        await view.evaluate((v) => (v.scrollLeft = v.scrollWidth));
        await page.waitForTimeout(150);
        const bar = row("a").locator(".studioBar");
        const r = await row("a")
          .locator("." + kind)
          .boundingBox();
        const date = dialog.locator('[data-studio-day="2027-01-29"]');
        const pos = await date.boundingBox();
        const x = pos.x + pos.width / 2,
          y = r.y + r.height / 2;
        await page.mouse.move(r.x + r.width / 2, y);
        await page.mouse.down();
        await page.mouse.move(x, y, { steps: 5 });
        await page.waitForTimeout(120);
        const before = await bar.getAttribute("title");
        if (mode === "zoom") await page.keyboard.down("Control");
        await page.mouse.wheel(
          mode === "horizontal" ? -68 : 0,
          mode === "vertical" ? 5800 : mode === "zoom" ? 130 : 0,
        );
        if (mode === "zoom") await page.keyboard.up("Control");
        await page.waitForTimeout(320);
        // Firefox limits each wheel event to about one page.
        if (mode === "vertical")
          for (let pass = 0; pass < 24; pass++) {
            if (await view.evaluate((v) => v.scrollTop > 5000)) break;
            await page.mouse.wheel(0, 5800);
            await page.waitForTimeout(80);
          }
        const info = await view.evaluate(
          (v, x) => ({
            left: v.scrollLeft,
            top: v.scrollTop,
            day: Array.from(v.querySelectorAll("[data-studio-day]")).find(
              (d) => {
                const r = d.getBoundingClientRect();
                return r.left <= x && x < r.right;
              },
            )?.dataset.studioDay,
          }),
          x,
        );
        const during = await bar.getAttribute("title");
        await page.mouse.up();
        await page.waitForTimeout(120);
        await btn("预览更改").click();
        await btn("确认保存").click();
        await dialog.waitFor({ state: "hidden" });
        const latest = await read(),
          p = latest.data.projects[0],
          a = p.rootTasks[0];
        const slots = schedule(a, latest.data.calendar).slots.map((s) => [
          s.day,
          s.load,
        ]);
        console.log({
          kind,
          mode,
          before,
          during,
          ...info,
          start: a.start,
          profile: a.profile,
          slots,
        });
        assert.equal(latest.revision, 3);
        assert.deepEqual(p.studio.order.slice(0, 4), [..."abdc"]);
        assert.ok(info.day && during.includes(info.day));
        if (mode === "vertical") assert.ok(info.top > 5000);
        assert.equal(a.start, info.day);
        if (info.day === "2027-01-29") {
          if (first) {
            assert.match(during, /2027-02-01/);
            // The final workday can be implicit in the stored profile.
            assert.deepEqual(slots, [
              ["2027-01-29", 0.39],
              ["2027-02-01", 0.36],
            ]);
          } else {
            assert.match(during, /超出 0[.]36 人日/);
            assert.deepEqual(slots, [[info.day, 0.75]]);
          }
        }
      },
    );
