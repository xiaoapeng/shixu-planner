import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
process.env.WB_MOBILE = "1";
const fail = [];
const pinch = !!process.env.STUDIO_GUTTER_PINCH;
await studio(
  (p) => {
    p.from = "2027-01-04";
    p.to = "2027-01-06";
    p.rootTasks.push({ ...p.rootTasks[0], id: "e", name: "任务e" });
    Object.assign(p.rootTasks[1], { owner: "p0", start: p.from });
  },
  async ({ page, row, btn, dialog, read }) => {
    const view = dialog.locator(".studioView"),
      day = dialog.locator('[data-studio-day="2027-01-06"]');
    const frame = () =>
      page.evaluate(
        () =>
          new Promise((r) =>
            requestAnimationFrame(() =>
              requestAnimationFrame(() => requestAnimationFrame(r)),
            ),
          ),
      );
    const capture = () =>
      view.evaluate((v) => ({
        vertical: v.scrollHeight > v.clientHeight,
        gutter: getComputedStyle(v).paddingRight,
        scroll: v.scrollLeft,
        active: v.dataset.gestureActive,
      }));
    const c = await page.context().newCDPSession(page);
    const before = await read();
    await btn("全局").tap();
    for (const width of [
      320, 321, 330, 342, 343, 360, 390, 430, 680, 681, 1024,
    ]) {
      await page.setViewportSize({ width, height: 844 });
      await row("a").locator(".studioName").tap();
      if (await btn("关闭特性详情").isVisible())
        await btn("关闭特性详情").tap();
      await frame();
      const delta = await view.evaluate(
        (v) =>
          v.clientHeight -
          v.querySelector(".studioHead").offsetHeight -
          Array.from(v.querySelectorAll("[data-studio-task]")).reduce(
            (sum, r) => sum + r.offsetHeight,
            0,
          ),
      );
      await page.setViewportSize({ width, height: 844 - delta + 18 });
      await frame();
      const b = await row("b").locator(".studioBar").boundingBox(),
        t = await day.boundingBox(),
        x = b.x + b.width / 2,
        y = b.y + b.height / 2,
        u = t.x + t.width / 2;
      const send = (phase, z) =>
        c.send("Input.dispatchTouchEvent", {
          type: "touch" + phase,
          touchPoints: phase === "End" ? [] : [{ x: z, y, id: 4 }],
        });
      const start = await capture();
      await send("Start", x);
      await send("Move", (x + u) / 2);
      await send("Move", u);
      await frame();
      const during = await capture(),
        dt = (await day.boundingBox()).x - t.x;
      if (pinch) {
        const two = async (type, a, b) => {
          await c.send("Input.dispatchTouchEvent", {
            type: "touch" + type,
            touchPoints: [
              { x: a, y, id: 4 },
              { x: b, y, id: 5 },
            ],
          });
          await frame();
        };
        await two("Start", u, x);
        const joined = await capture();
        const delta = (await day.boundingBox()).x - t.x;
        await two("Move", u - (u - x) / 5, x + (u - x) / 5);
        await two("Move", u, x);
        await send("End", u);
        await frame();
        const end = await capture();
        const dirty = await btn("撤销").isEnabled();
        console.log(
          JSON.stringify({
            width,
            start,
            during,
            joined,
            end,
            dt,
            delta,
            dirty,
          }),
        );
        if (
          !during.active ||
          joined.active ||
          joined.vertical ||
          end.vertical ||
          Math.abs(delta) > 1 ||
          Math.abs(dt) > 1 ||
          dirty
        )
          fail.push(width);
        continue;
      }
      await send("End", u);
      await frame();
      const end = await capture(),
        placed = await dialog.getByLabel("批次起点").inputValue();
      console.log(JSON.stringify({ width, start, during, end, dt, placed }));
      if (
        start.vertical ||
        !during.vertical ||
        !end.vertical ||
        Math.abs(dt) > 1 ||
        placed !== "2027-01-06"
      )
        fail.push(width);
      if (await btn("撤销").isEnabled()) await btn("撤销").tap();
    }
    await c.detach();
    assert.equal((await read()).revision, before.revision);
    assert.deepEqual(fail, []);
  },
  "2027-01-04",
);
