import { studio } from "./studio-wb-fixture.mjs";
import assert from "node:assert/strict";
const failures = [];
for (const leading of [false, true])
  await studio(
    (p) => {
      const [a, b, c, d] = p.rootTasks;
      for (const t of [a, b, c]) t.start = "2027-01-04";
      if (leading) a.profile = [0, 1];
      if (!leading)
        for (let i = 0; i < 3; i++)
          p.rootTasks.push({ ...b, id: "more" + i, name: "其他" + i });
      d.start = "2027-01-05";
      d.days = 4;
      d.predecessors = leading
        ? [{ id: "a", type: "SS", lag: 0 }]
        : p.rootTasks.filter((t) => t !== d).map((t) => ({ id: t.id, lag: 0 }));
    },
    async ({ dialog }) => {
      const coords = await dialog.evaluate((el) => {
        const days = Array.from(el.querySelectorAll("[data-studio-day]"));
        const day = (x) =>
          days.find((d) => {
            const r = d.getBoundingClientRect();
            return x >= r.left && x < r.right;
          })?.dataset.studioDay;
        return Array.from(el.querySelectorAll("[data-studio-edge]"), (g) => {
          const src = g.querySelector("circle").getBoundingClientRect();
          const arrow = g.querySelector("path[transform]");
          const point = new DOMPoint(0, 0).matrixTransform(
            arrow.getScreenCTM(),
          );
          return [day((src.left + src.right) / 2), day(point.x)];
        });
      });
      console.log(leading ? "前导暂停 SS" : "六个 FS", coords);
      assert.equal(coords.length, leading ? 1 : 6);
      for (const [s, t] of coords)
        if (s !== (leading ? "2027-01-05" : "2027-01-04") || t !== "2027-01-05")
          failures.push([s, t]);
    },
  );
assert.deepEqual(failures, []);
