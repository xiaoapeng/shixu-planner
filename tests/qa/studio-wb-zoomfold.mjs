import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
import {
  jan,
  fri,
  mon,
  tue,
  wed,
  zoomProject,
} from "./studio-zoom-fixture.mjs";
const failed = [];
const add = (d, n) =>
  new Date(Date.parse(d) + 86400000 * n).toISOString().slice(0, 10);
const open = (d) => d !== mon && ![0, 6].includes(new Date(d).getUTCDay());
for (const gate of [true, false])
  await studio(
    (p, data) => {
      zoomProject(p, data);
      p.studio = { order: [..."cabd"], batches: [["c", "a", "b"]], fixed: [] };
      p.rootTasks[3].predecessors = [
        { id: "c", lag: 0, type: "SS" },
        { id: "a", lag: 0, ...(gate ? { gate: "release" } : { type: "FF" }) },
        { id: "b", lag: 0 },
      ];
    },
    async ({ page, dialog, btn, read }) => {
      const initial = await read();
      const expected = [
        ["c", "a", jan + "27", jan + "28"],
        ["a", "b", fri, tue],
        ["c", "d", jan + "27", wed],
        ["a", "d", gate ? fri : wed, wed],
        ["b", "d", tue, wed],
      ];
      let checks = 0;
      for (const folded of [false, true]) {
        if (folded) await btn("折叠A批").click();
        for (const rest of [true, false]) {
          await dialog.getByLabel("休息日").setChecked(rest);
          for (const mode of ["日", "周", "月", "全局"]) {
            await btn(mode).click();
            await page.evaluate(
              () =>
                new Promise((r) =>
                  requestAnimationFrame(() => requestAnimationFrame(r)),
                ),
            );
            const { left, cell, first, last, edges } = await dialog.evaluate(
              (root) => {
                const axis = root.querySelector("[data-axis-ruler]"),
                  center = (e) => {
                    const b = e.getBoundingClientRect();
                    return b.x + b.width / 2;
                  };
                return {
                  left: axis.getBoundingClientRect().left,
                  cell: +axis.dataset.cell,
                  first: axis.dataset.first,
                  last: axis.dataset.last,
                  edges: [...root.querySelectorAll("[data-studio-edge]")].map(
                    (g) => ({
                      title: g.querySelector("title").textContent,
                      x: center(g.querySelector("circle")),
                      u: center(g.querySelector("path[transform]")),
                    }),
                  ),
                };
              },
            );
            const dates = [];
            for (let d = first; d <= last; d = add(d, 1))
              if (rest || open(d)) dates.push(d);
            const tag = { gate, folded, rest, mode, first, last };
            for (const [id, target, from, to] of expected) {
              const edge = edges.find(
                (e) =>
                  e.title.includes("任务" + id) &&
                  e.title.includes("任务" + target),
              );
              const visible =
                !(folded && target !== "d") &&
                dates.includes(from) &&
                dates.includes(to);
              const inDay = (x, d) => {
                const pos = (x - left) / cell,
                  idx = dates.indexOf(d);
                return pos >= idx - 0.01 && pos <= idx + 1.01;
              };
              if (
                visible
                  ? !edge || !inDay(edge.x, from) || !inDay(edge.u, to)
                  : !!edge
              )
                failed.push({ tag, id, target, from, to, edge, cell, left });
              checks++;
            }
          }
        }
      }
      console.log({ gate, checks, failures: failed.length });
      assert.equal((await read()).revision, initial.revision);
      assert.ok(await btn("预览更改").isDisabled());
    },
  );
assert.deepEqual(failed, []);
