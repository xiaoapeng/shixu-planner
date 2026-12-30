import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const fri = "2027-01-29",
  sun = "2027-01-31";
const failed = [];
for (const both of [false, true])
  await studio(
    (p) => {
      p.from = "2027-01-01";
      p.to = sun;
      p.phases = [{ id: "s", date: p.from, name: "研发", color: 0 }];
      p.marks = (both ? [fri, sun] : [sun]).map((date, i) => ({
        id: "m" + i,
        name: "交接" + i,
        date,
        color: i,
      }));
      Object.assign(p.rootTasks[0], {
        start: fri,
        owner: "p2",
        phaseDeadline: { id: "s", advance: 0 },
      });
    },
    async ({ page, dialog, btn, read }) => {
      const initial = await read();
      for (const mode of ["默认", "全局", "周"])
        for (const rest of [false, true]) {
          await dialog.getByLabel("休息日").setChecked(rest);
          if (mode !== "默认") await btn(mode).click();
          await page.evaluate(
            () =>
              new Promise((r) =>
                requestAnimationFrame(() => requestAnimationFrame(r)),
              ),
          );
          const state = await dialog.evaluate((root) => {
            const axis = root.querySelector("[data-axis-ruler]"),
              x = axis.getBoundingClientRect().left;
            const at = (el) =>
              Math.round((el.getBoundingClientRect().left - x) * 100) / 100;
            return {
              first: axis.dataset.first,
              last: axis.dataset.last,
              cell: +axis.dataset.cell,
              lines: [...root.querySelectorAll(".studioShade.milestone")].map(
                at,
              ),
              deadline: at(root.querySelector(".studioDeadline")),
              label: [...root.querySelectorAll(".studioMarks span")]
                .map((m) => m.title)
                .join(" "),
            };
          });
          const expected = [];
          let n = 0;
          for (
            let d = state.first;
            d <= state.last;
            d = new Date(Date.parse(d) + 86400000).toISOString().slice(0, 10)
          ) {
            if (d === sun || (both && d === fri)) expected.push(n * state.cell);
            if (rest || ![0, 6].includes(new Date(d).getUTCDay())) n++;
          }
          assert.ok(state.label.includes(sun));
          console.log({ both, mode, rest, ...state, expected });
          if (
            state.lines.length !== expected.length ||
            state.lines.some((x, i) => Math.abs(x - expected[i]) > 1.6)
          )
            failed.push([both, mode, rest]);
        }
      assert.equal((await read()).revision, initial.revision);
    },
  );
assert.deepEqual(failed, []);
