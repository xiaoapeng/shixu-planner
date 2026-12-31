import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const target = process.env.STUDIO_WIRE_POINT || "middle";
const mobile = process.env.WB_MOBILE === "1";
const results = [],
  clipped = [];
const leading = !!process.env.STUDIO_WIRE_LEFT;
const start = leading ? "2027-01-02" : "2027-01-29";
const actual = leading ? "2027-01-03" : "2027-01-31";
await studio(
  (p) => {
    if (leading) p.from = start;
    p.to = "2027-01-31";
    const [a, b] = p.rootTasks;
    Object.assign(a, { owner: "p2", start, actual });
    Object.assign(b, {
      owner: "p0",
      start,
      actual,
      predecessors: [{ id: "a", type: "FF", lag: 0 }],
    });
    p.marks = [{ id: "m", name: "交接", date: actual, color: 1 }];
  },
  async ({ page, dialog, btn, read }) => {
    for (const rest of [true, false]) {
      await dialog.getByLabel("休息日").setChecked(rest);
      await btn("全局").click();
      const wire = dialog.locator("[data-studio-edge] .hit");
      await wire.waitFor({ state: "attached", timeout: 2000 });
      const state = await wire.evaluate((e) => {
        const svg = e.ownerSVGElement;
        const point = e
          .getPointAtLength(e.getTotalLength() / 2)
          .matrixTransform(e.getScreenCTM());
        const { left, right } = svg.getBoundingClientRect();
        const marker = e.parentNode
          .querySelector("path[transform]")
          .getBoundingClientRect();
        const source = e.parentNode
          .querySelector("circle")
          .getBoundingClientRect();
        const tip = new DOMPoint(0, -2).matrixTransform(
          e.parentNode.querySelector("path[transform]").getScreenCTM(),
        );
        const dot = {
          x: source.x + source.width / 2,
          y: source.y + source.height / 2,
        };
        const active = (p) =>
          document.elementFromPoint(p.x, p.y)?.closest("[data-studio-edge]") ===
          e.parentNode;
        const inside = [];
        for (
          let x = Math.floor(point.x) - 8;
          x <= Math.ceil(point.x) + 8;
          x++
        ) {
          if (document.elementFromPoint(x, point.y) === e) inside.push(x);
        }
        return {
          tip: { x: tip.x, y: tip.y, active: active(tip) },
          dot: { ...dot, active: active(dot) },
          x: point.x,
          y: point.y,
          left,
          right,
          marker: [marker.x, marker.right],
          source: [source.x, source.right],
          inside,
          overflow: getComputedStyle(svg).overflow,
        };
      });
      console.log({ rest, mobile, leading, state });
      for (const key of ["source", "marker"])
        if (
          state[key][0] < state.left - 0.05 ||
          state[key][1] > state.right + 0.05
        )
          clipped.push({ rest, key });
      assert.ok(state.inside.length);
      assert.ok(state.tip.active && state.dot.active);
      const { x, y } =
        target === "middle"
          ? { x: state.inside[Math.floor(state.inside.length / 2)], y: state.y }
          : state[target];
      // WebKit and Firefox truncate fractional tap coordinates. Use the
      // nearest physical target in CSS pixels and verify it before tapping.
      if (mobile) {
        const tap = { x: Math.round(x), y: Math.round(y) };
        assert.ok(
          await wire.evaluate(
            (path, p) =>
              document
                .elementFromPoint(p.x, p.y)
                ?.closest("[data-studio-edge]") === path.parentNode,
            tap,
          ),
        );
        await page.touchscreen.tap(tap.x, tap.y);
      } else await page.mouse.click(x, y);
      const pairs = dialog.locator(".studioPair");
      await pairs.first().waitFor({ timeout: 1800 });
      assert.equal(await pairs.count(), 1);
      results.push(await pairs.first().innerText());
      await page.keyboard.press("Escape");
      await pairs.first().waitFor({ state: "hidden" });
    }
    assert.deepEqual(results[0], results[1]);
    assert.equal((await read()).revision, 2);
  },
  "2027-02-03",
);

assert.deepEqual(clipped, []);
