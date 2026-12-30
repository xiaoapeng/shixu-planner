import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
process.env.WB_MOBILE = "1";
if (!process.env.WB_ENGINE || process.env.WB_ENGINE === "chromium")
  for (const end of ["pinch", "return", "escape", "cancel"])
    await studio(
      (p) => {
        Object.assign(p.rootTasks[0], { start: "2027-01-28", owner: "p2" });
        p.studio = { order: [..."abcd"], fixed: [], batches: [["a"]] };
      },
      async ({ dialog, page, row, btn, read }) => {
        await page.setViewportSize({ width: 540, height: 844 });
        await row("c").locator(".studioRank").press("ArrowDown");
        await dialog.getByLabel("休息日").check();
        await dialog
          .locator(".studioView")
          .evaluate((e) => (e.scrollLeft = e.scrollWidth));
        const bar = row("a").locator(".studioBar");
        const rect = await bar.boundingBox();
        const point = async (d) => {
          const r = await dialog
            .locator('[data-studio-day="2027-01-' + d + '"]')
            .boundingBox();
          return { x: r.x + r.width / 2, y: rect.y + rect.height / 2, id: 1 };
        };
        const start = await point(28),
          outside = await point(30),
          back = await point(27);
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
        await send("Move", outside);
        await row("a").locator(".studioOutside").waitFor({ timeout: 2000 });
        if (end === "pinch") {
          const other = { ...back, id: 2 };
          await send("Start", outside, other);
          await send("Move", outside, { ...other, x: other.x - 68 });
        } else if (end === "escape") await page.keyboard.press("Escape");
        else if (end === "return") await send("Move", back);
        await send(end === "cancel" ? "Cancel" : "End");
        const axis = dialog.locator("[data-axis-ruler]");
        const state = await axis.evaluate((e) => ({ ...e.dataset }));
        console.log({ end, state });
        if (end === "pinch") assert.notEqual(state.first, "2027-01-01");
        await btn("全局").click();
        assert.equal(await axis.getAttribute("data-last"), "2027-03-31");
        await btn("预览更改").click();
        await btn("确认保存").click();
        await dialog.waitFor({ state: "hidden" });
        const p = (await read()).data.projects[0];
        console.log(end, p.rootTasks[0].start, p.studio.order);
        assert.deepEqual(p.studio.order, [..."abdc"]);
        assert.equal(
          p.rootTasks[0].start,
          end === "return" ? "2027-01-27" : "2027-01-28",
        );
      },
    );
