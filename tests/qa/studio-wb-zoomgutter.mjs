import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
process.env.WB_MOBILE = "1";
const failures = [];
await studio(
  (p) => {
    const end = "2027-03-31";
    p.rootTasks = Array.from({ length: 12 }, (_, i) => ({
      id: i ? "r" + i : "a",
      name: "验证" + i,
      days: 0.01,
      rate: 0.01,
      owner: "p0",
      start: i === 11 ? end : "2027-01-29",
      predecessors: i === 11 ? [{ id: "a", type: "FF", lag: 0 }] : [],
    }));
    const order = p.rootTasks.map((t) => t.id);
    p.studio = { order, batches: [order.slice(0, -1)], fixed: [] };
    p.marks = [{ id: "m", name: "季度里程碑", date: end, color: 1 }];
    p.phases = [{ id: "f", name: "验收", date: "2027-01-29", color: 1 }];
  },
  async ({ page, dialog, btn, read }) => {
    const initial = await read();
    await btn("全局").tap();
    const view = dialog.locator(".studioView");
    let checks = 0;
    for (const width of [
      320, 321, 342, 360, 374, 390, 430, 680, 681, 920, 921, 1280,
    ]) {
      await page.setViewportSize({ width, height: 844 });
      for (const op of ["折叠", "展开"]) {
        await btn(op + "A批").tap();
        for (const rest of [true, false]) {
          await dialog.getByLabel("休息日").setChecked(rest);
          const state = await view.evaluate(async (v) => {
            for (let i = 0; i < 4; i++)
              await new Promise((r) => requestAnimationFrame(r));
            const box = (s) => v.querySelector(s).getBoundingClientRect();
            const right = box("[data-axis-ruler]").right;
            const canvas = box(".studioCanvas");
            const label = box(".studioLabelHead");
            const vertical = v.scrollHeight > v.clientHeight;
            const gutter = parseFloat(getComputedStyle(v).paddingRight);
            const dx = [
              ".studioTimeline",
              ".studioBalance [data-axis-overlay]:last-child",
              ".studioDays > :last-child",
            ].map((s) => +(box(s).right - right).toFixed(2));
            const bar = box('.studioTrack[data-studio-end="r11"]');
            const cell = Number(
              v.querySelector("[data-axis-ruler]").dataset.cell,
            );
            dx.push(
              (bar.left + bar.right) / 2 -
                Math.min(right - cell / 2, right - bar.width / 2),
            );
            return {
              gutter,
              vertical,
              right,
              dx,
              scroll: v.scrollWidth - v.clientWidth,
              left: label.right,
              plot: canvas.right - label.right,
              edges: v.querySelectorAll("[data-studio-edge]").length,
            };
          });
          checks++;
          if (
            state.vertical !== (op === "展开") ||
            state.scroll > 1 ||
            Math.abs(state.right + state.gutter - width) > 1 ||
            state.dx.some((x) => Math.abs(x) > 1) ||
            state.edges !== 1 ||
            state.plot < 101
          )
            failures.push({ width, op, rest, ...state });
        }
      }
    }
    console.log(JSON.stringify({ checks, failures: failures.slice(0, 3) }));
    assert.equal((await read()).revision, initial.revision);
    assert.equal(failures.length, 0);
  },
);
