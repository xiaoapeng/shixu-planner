import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const dates = ["10", "17", "24", "31"].map((day) => "2027-01-" + day);
const failed = [];
const shorter = !!process.env.STUDIO_DEADLINE_SHORT;
await studio(
  (p) => {
    p.from = "2027-01-01";
    p.to = "2027-01-31";
    p.phases = ["01", "11", "18", "25"].map((day, i) => ({
      id: "s" + i,
      date: "2027-01-" + day,
      name: "阶段" + i,
      color: i,
    }));
    p.rootTasks.forEach((t, i) =>
      Object.assign(t, {
        owner: "p2",
        start: "2027-01-0" + (4 + i),
        phaseDeadline: { id: "s" + i, advance: 0 },
      }),
    );
    p.studio = { order: [..."abcd"], batches: [[..."abcd"]], fixed: [] };
    if (shorter) {
      for (let i = 0; i < 14; i++) {
        const id = "extra" + i;
        p.rootTasks.push({
          id,
          name: "追加项" + i,
          owner: "p0",
          start: "",
          days: 1,
          rate: 1,
        });
        if (i < 4) p.studio.order.unshift(id);
        else p.studio.order.push(id);
      }
    }
    if (process.env.STUDIO_DEADLINE_SCROLL) {
      for (let i = 0; i < 160; i++) {
        const id = "extra" + i;
        p.rootTasks.push({
          id,
          name: "追加项" + i,
          owner: "p0",
          start: "",
          days: 1,
          rate: 1,
        });
        p.studio.order.push(id);
      }
    }
    if (process.env.STUDIO_DEADLINE_FAR)
      p.marks = [{ id: "m", name: "里程碑", color: 2, date: "2027-09-30" }];
  },
  async ({ page, btn, dialog, row, read }) => {
    await btn("折叠A批").click();
    if (process.env.STUDIO_DEADLINE_SCROLL) {
      await btn("全局").click();
      const label = row("a").locator(".studioDeadline button").first();
      const touch = !!process.env.STUDIO_DEADLINE_SWIPE;
      if (touch) await label.tap();
      else await label.click();
      const view = dialog.locator(".studioView");
      const box = await view.boundingBox();
      await page.mouse.move(box.x + 70, box.y + box.height - 80);
      const session = touch ? await page.context().newCDPSession(page) : null;
      let max = 0;
      for (const delta of touch ? [180, 180] : [150, 250, 1200]) {
        if (session) {
          for (let i = 0; i <= 12; i++)
            await session.send("Input.dispatchTouchEvent", {
              type: i ? "touchMove" : "touchStart",
              touchPoints: [
                {
                  x: box.x + box.width - 30,
                  y: box.y + box.height - 80 - (delta * i) / 12,
                },
              ],
            });
          await session.send("Input.dispatchTouchEvent", {
            type: "touchEnd",
            touchPoints: [],
          });
        } else await page.mouse.wheel(0, delta);
        await page.evaluate(
          () =>
            new Promise((r) =>
              requestAnimationFrame(() =>
                requestAnimationFrame(() => requestAnimationFrame(r)),
              ),
            ),
        );
        const data = await view.evaluate((el) => {
          const label = el.querySelector(".studioDeadline button");
          const tip = document.querySelector(".studioScaleDetail");
          const r = tip?.getBoundingClientRect();
          return {
            top: el.scrollTop,
            view: el.getBoundingClientRect().top,
            label: label?.getBoundingClientRect().top,
            panel: r && [r.top, r.bottom],
            focus: document.activeElement.tagName,
            blocked: [
              ...document.querySelectorAll(
                ".studioTop button,.studioTools button",
              ),
            ]
              .filter((b) => {
                const t = b.getBoundingClientRect();
                return (
                  tip &&
                  t.width > 0 &&
                  document.elementFromPoint(
                    t.x + t.width / 2,
                    t.y + t.height / 2,
                  ) === tip
                );
              })
              .map((b) => b.ariaLabel || b.title || b.innerText),
            under:
              r &&
              document
                .elementsFromPoint(r.x + 15, r.y + 15)
                .slice(1, 4)
                .map((t) => t.className),
          };
        });
        console.log(JSON.stringify(data));
        max = Math.max(max, data.top);
        if (data.panel && data.panel[1] < data.view) failed.push(data.top);
      }
      await session?.detach();
      assert.ok(max > 100);
      assert.equal((await read()).revision, 2);
      assert.deepEqual(failed, []);
      return;
    }
    if (shorter || process.env.STUDIO_DEADLINE_ROTATE) {
      const resize = async (width, height) => {
        await page.setViewportSize({ width, height });
        await page.evaluate(
          () =>
            new Promise((r) =>
              requestAnimationFrame(() => requestAnimationFrame(r)),
            ),
        );
      };
      await resize(
        ...(shorter
          ? [process.env.STUDIO_HEIGHT_ONLY ? 844 : 390, 844]
          : [844, 390]),
      );
      await btn("全局").click();
      const buttons = row("a").locator(".studioDeadline button");
      const open = process.env.STUDIO_DEADLINE_FIRST
        ? buttons.first()
        : buttons.last();
      const tip = dialog.locator(".studioScaleDetail");
      if (process.env.WB_MOBILE === "1") await open.tap();
      else await open.click();
      const before = await tip.innerText();
      await resize(...(shorter ? [844, 390] : [390, 844]));
      const after = (await tip.isVisible()) ? await tip.innerText() : null;
      if (shorter) {
        const location = await dialog.evaluate((root) => {
          const target = document.activeElement.getBoundingClientRect(),
            panel = root.querySelector(".studioScaleDetail");
          const bottom =
            root.querySelector(".studioBalance")?.getBoundingClientRect().top ??
            root.querySelector(".studioView").getBoundingClientRect().bottom;
          return {
            anchor: target.top,
            bottom,
            panel: panel?.getBoundingClientRect().top,
          };
        });
        console.log({ location, after });
        assert.ok(!after || location.anchor < location.bottom);
        assert.equal((await read()).revision, 2);
        return;
      }
      const focus = await page.evaluate(
        () =>
          document.activeElement.className || document.activeElement.tagName,
      );
      await page.keyboard.press("Escape");
      console.log(
        JSON.stringify({
          before,
          after,
          focus,
          stillOpen: await dialog.isVisible(),
        }),
      );
      assert.ok(after?.includes(before));
      assert.ok(await dialog.isVisible());
      assert.equal((await read()).revision, 2);
      return;
    }
    const widths = process.env.STUDIO_DEADLINE_RESIZE
      ? [320, 360, 390, 414, 540, 568, 667, 768, 844, 900, 1024, 1280, 1366]
      : [page.viewportSize().width];
    for (const width of widths) {
      await page.setViewportSize({ width, height: 844 });
      for (const rest of [false, true]) {
        await dialog.getByLabel("休息日").setChecked(rest);
        await btn("全局").click();
        await page.evaluate(
          () =>
            new Promise((r) =>
              requestAnimationFrame(() => requestAnimationFrame(r)),
            ),
        );
        const state = await row("a").evaluate((el) => {
          const lines = [...el.querySelectorAll(".studioDeadline")];
          const tags = [...el.querySelectorAll(".studioDeadline span")].map(
            (s) => {
              const r = s.getBoundingClientRect();
              return [s.innerText, r.left, r.right, r.top, r.bottom];
            },
          );
          const track = el
            .querySelector(".studioTimeline")
            .getBoundingClientRect();
          return {
            lines: lines.map((l) => l.title),
            tags,
            left: track.left,
            right: track.right,
          };
        });
        console.log(JSON.stringify({ width, rest, ...state }));
        if (!rest && process.env.STUDIO_DEADLINE_DETAIL) {
          const buttons = row("a").locator(".studioDeadline button");
          const found = [];
          for (const button of await buttons.all()) {
            if (process.env.WB_MOBILE === "1") await button.tap();
            else await button.click();
            const tip = dialog.locator(".studioScaleDetail");
            found.push(...(await tip.innerText()).match(/2027-01-\d+/g));
            await page.keyboard.press("Escape");
            await tip.waitFor({ state: "hidden" });
            assert.ok(await dialog.isVisible());
          }
          assert.deepEqual(found, dates);
        }
        for (const a of state.tags)
          if (a[1] < state.left - 1 || a[2] > state.right + 1)
            failed.push([width, "outside", a[0]]);
        for (const d of dates)
          assert.ok(state.lines.some((t) => t.includes(d)));
        for (const [i, a] of state.tags.entries())
          for (const b of state.tags.slice(i + 1))
            if (
              Math.min(a[2], b[2]) - Math.max(a[1], b[1]) > 1 &&
              Math.min(a[4], b[4]) - Math.max(a[3], b[3]) > 1
            )
              failed.push([width, a[0], b[0]]);
      }
    }
    assert.equal((await read()).revision, 2);
    assert.deepEqual(failed, []);
  },
);
