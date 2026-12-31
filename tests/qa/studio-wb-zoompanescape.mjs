import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const touch = process.env.WB_MOBILE === "1";
const pinch = touch && !!process.env.STUDIO_ESCAPE_PINCH;
const track = !!process.env.STUDIO_ESCAPE_TRACK;
const results = [];
for (const dirty of [true, false])
  await studio(
    (p) => {
      p.from = "2027-01-04";
      p.to = "2027-02-17";
      p.rootTasks[0].owner = "p0";
      p.studio = { order: [..."abcd"], batches: [["a"]], fixed: [] };
    },
    async ({ page, dialog, row, btn, read }) => {
      if (dirty) await row("c").locator(".studioRank").press("ArrowDown");
      await row("a").locator(".studioName").click();
      const input = dialog.getByLabel("批次起点");
      await input.fill("2027-02-16");
      const axis = dialog.locator("[data-axis-ruler]");
      const bounds = async () =>
        (await axis.isVisible())
          ? axis.evaluate((el) => [el.dataset.first, el.dataset.last])
          : null;
      const settle = () =>
        page.evaluate(
          () =>
            new Promise((r) =>
              requestAnimationFrame(() => requestAnimationFrame(() => r())),
            ),
        );
      const r = await dialog
        .locator('[data-studio-day="2027-01-04"]')
        .boundingBox();
      const start = { x: r.x + r.width / 2, y: r.y + r.height / 2, id: 1 };
      if (track) {
        const lane = await row("b").locator(".studioTimeline").boundingBox();
        start.y = lane.y + lane.height / 2;
        const point = await page.evaluate(({ x, y }) => {
          const hits = [];
          for (const dy of [0, -18, 18, -24, 24]) {
            const el = document.elementFromPoint(x, y + dy);
            hits.push(el?.className);
            if (el?.matches(".studioTimeline")) return { y: y + dy, hits };
          }
          return { hits };
        }, start);
        assert.ok(point.y, JSON.stringify({ start, lane, point }));
        start.y = point.y;
      }
      const dev = touch ? await page.context().newCDPSession(page) : null;
      const send = (type, delta = 0) =>
        dev.send("Input.dispatchTouchEvent", {
          type,
          touchPoints:
            type === "touchEnd" ? [] : [{ ...start, x: start.x - delta }],
        });
      const move = async (delta) => {
        if (pinch) {
          await dev.send("Input.dispatchTouchEvent", {
            type: "touchMove",
            touchPoints: [
              start,
              { ...start, id: 2, x: start.x - 65 - (delta === 40 ? 20 : -32) },
            ],
          });
        } else if (touch) await send("touchMove", delta);
        else await page.mouse.move(start.x - delta, start.y, { steps: 3 });
        await settle();
      };
      if (touch) await send("touchStart");
      else {
        await page.mouse.move(start.x, start.y);
        await page.mouse.down();
      }
      if (pinch) {
        await dev.send("Input.dispatchTouchEvent", {
          type: "touchStart",
          touchPoints: [start, { ...start, x: start.x - 65, id: 2 }],
        });
      }
      const old = await bounds();
      await move(40);
      const active = await bounds();
      assert.notDeepEqual(active, old);
      await page.keyboard.press("Escape");
      await settle();
      const panel = await btn("继续编辑").isVisible(),
        escaped = await bounds();
      await move(80);
      await move(110);
      if (touch) await send("touchEnd");
      else await page.mouse.up();
      await settle();
      const after = await bounds();
      console.log({
        touch,
        track,
        pinch,
        dirty,
        old,
        active,
        panel,
        escaped,
        after,
      });
      assert.equal((await read()).revision, 2);
      results.push(
        Boolean(escaped && !panel && escaped.join() === after?.join()),
      );
      if (panel) await btn("继续编辑").click();
      if (after) {
        assert.equal(await input.inputValue(), "2027-02-16");
        assert.equal(await btn("撤销").isEnabled(), dirty);
        if (!panel) {
          await page.keyboard.press("Escape");
          if (dirty) await btn("继续编辑").waitFor({ timeout: 2000 });
          else await dialog.waitFor({ state: "hidden", timeout: 2000 });
        }
      }
    },
  );
assert.deepEqual(results, [true, true]);
