import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const failures = [];
await studio(
  (p) => {
    p.from = "2027-01-30";
    p.to = "2027-01-31";
    p.phases = [{ id: "s", name: "周末验收", date: p.from, color: 2 }];
    p.marks = ["2027-01-04", p.from, "2027-02-10"].map((date, i) => ({
      id: "m" + i,
      name: "里程" + i,
      date,
      color: i,
    }));
  },
  async ({ page, dialog, btn, read }) => {
    for (const mode of ["全局", "月", "周"]) {
      await btn(mode).click();
      for (const rest of [true, false]) {
        await dialog.getByLabel("休息日").setChecked(rest);
        await page.evaluate(
          () =>
            new Promise((r) =>
              requestAnimationFrame(() => requestAnimationFrame(r)),
            ),
        );
        const state = await dialog.evaluate((root) => {
          const el = root.querySelector("[data-axis-ruler]");
          const x = el.getBoundingClientRect().x;
          const label = root.querySelector(".studioPhases button"),
            r = label?.getBoundingClientRect();
          return {
            ...el.dataset,
            width: el.getBoundingClientRect().width,
            phase: r && [r.x - x, r.width],
            title: label?.ariaLabel,
            marks: [...root.querySelectorAll(".studioShade.milestone")].map(
              (e) => e.getBoundingClientRect().x - x,
            ),
          };
        });
        console.log({ mode, rest, state });
        if (state.first > "2027-01-30" || state.last < "2027-01-31") continue;
        assert.match(state.title, /周末验收/);
        if (!rest && state.phase[1] >= state.width - 1) failures.push(mode);
      }
    }
    assert.equal((await read()).revision, 2);
  },
);
assert.deepEqual(failures, []);
