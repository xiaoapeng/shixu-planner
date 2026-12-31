import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const failed = [];
for (const end of ["2027-02-02", "2027-02-28", "2027-03-01"]) {
  await studio(
    (p) => {
      const [a, b, c, d] = p.rootTasks;
      Object.assign(a, {
        start: "2027-01-11",
        owner: "p2",
        actual: "2027-02-01",
      });
      Object.assign(b, {
        start: "2027-01-12",
        owner: "p0",
        actual: end,
        predecessors: [
          { id: "a", type: "FF", lag: 0 },
          { id: "c", type: "SF", lag: 0 },
        ],
      });
      Object.assign(c, { start: "2027-02-01", owner: "p0" });
      Object.assign(d, {
        start: "2027-02-02",
        owner: "p2",
        predecessors: [
          { id: "c", type: "SS", lag: 0 },
          { id: "a", lag: 0 },
        ],
      });
    },
    async ({ page, btn, dialog, read }) => {
      const before = await read();
      await dialog.getByLabel("排期月份").fill("2027-02");
      for (const mode of ["默认", "月", "全局"])
        for (const rest of [false, true]) {
          if (mode !== "默认") await btn(mode).click();
          await dialog.getByLabel("休息日").setChecked(rest);
          await page.evaluate(
            () =>
              new Promise((r) =>
                requestAnimationFrame(() => requestAnimationFrame(r)),
              ),
          );
          const state = await dialog.evaluate((root) => {
            const axis = root.querySelector("[data-axis-ruler]"),
              x = axis.getBoundingClientRect().x;
            const center = (e) => {
              const r = e.getBoundingClientRect();
              return r.x - x + r.width / 2;
            };
            return {
              ...axis.dataset,
              edges: [...root.querySelectorAll("[data-studio-edge]")].map(
                (g) => ({
                  pair: g
                    .querySelector("title")
                    .textContent.match(/任务[a-d]/g)
                    .map((s) => s.slice(-1))
                    .join(""),
                  x: center(g.querySelector("circle")),
                  u: center(g.querySelector("path[transform]")),
                }),
              ),
            };
          });
          const days = [];
          for (
            let d = state.first;
            d <= state.last;
            d = new Date(Date.parse(d) + 86400000).toISOString().slice(0, 10)
          )
            if (rest || ![0, 6].includes(new Date(d).getUTCDay())) days.push(d);
          const inDay = (x, d) => {
            const i = days.filter((day) => day < d).length;
            // Hidden dates retain their exact logical boundary. At either
            // outer edge, the drawn tip must touch it without clipping.
            if (!days.includes(d) && (i === 0 || i === days.length)) {
              const half = 4 * Math.min(1, state.cell / 17);
              const target = i === 0 ? half : i * state.cell - half;
              return Math.abs(x - target) < 0.1;
            }
            return (
              x >= i * state.cell - 0.1 &&
              x <= (i + Number(days.includes(d))) * state.cell + 0.1
            );
          };
          for (const pair of ["ab", "cb", "cd", "ad"]) {
            const from = "2027-02-01",
              to = pair[1] === "b" ? end : "2027-02-02";
            const edge = state.edges.find((e) => e.pair === pair);
            const visible = from >= state.first && to <= state.last;
            if (
              visible
                ? !edge || !inDay(edge.x, from) || !inDay(edge.u, to)
                : !!edge
            )
              failed.push({ mode, end, rest, pair, edge, state });
          }
          console.log({
            mode,
            end,
            rest,
            count: state.edges.length,
            failures: failed.length,
          });
        }
      assert.equal((await read()).revision, before.revision);
    },
    "2027-03-02",
  );
}
assert.deepEqual(failed, []);
