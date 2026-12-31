import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";

// Two adjacent FF sources share a batch. Folding it must not mount every row.
for (const n of [199, 200, 201])
  await studio(
    (p) => {
      const ids = Array.from({ length: n }, (_, i) => (i ? "r" + i : "a"));
      p.rootTasks = ids.map((id, i) => ({
        id,
        name: "工序" + i,
        owner: i < 2 ? "p1" : "p" + (i % 3),
        rate: 0.01,
        days: 0.01,
        start: "2027-01-15",
        actual: "2027-01-15",
        predecessors: (i < 2
          ? []
          : i === 2
            ? ids.slice(0, 2)
            : [ids[i - 1]]
        ).map((id) => ({ id, type: "FF", lag: 0 })),
      }));
      p.studio = {
        order: ids,
        batches: [ids.slice(0, 2), ...ids.slice(2).map((id) => [id])],
        fixed: [],
      };
    },
    async ({ dialog, btn, read }) => {
      const initial = await read();
      await btn("全局").click();
      const results = await dialog.evaluate(async (root) => {
        const frame = () => new Promise((r) => requestAnimationFrame(r));
        const rows = () =>
          root.querySelectorAll(".studioRow:not(.studioPlaceholder)").length;
        const out = [];
        await frame();
        await frame();
        for (let i = 0; i < 5; i++) {
          for (const op of ["折叠", "展开"]) {
            const trigger = root.querySelector(
              'button[aria-label="' + op + 'A批"]',
            );
            const before = rows(),
              t = performance.now();
            trigger.click();
            await Promise.resolve();
            void root.offsetHeight;
            const layoutMs = performance.now() - t;
            await frame();
            await frame();
            out.push({
              op,
              before,
              layoutMs,
              mounted: rows(),
              total: root.querySelectorAll(".studioRow").length,
            });
          }
        }
        return out;
      });
      for (const op of ["折叠", "展开"]) {
        const list = results
          .filter((r) => r.op === op)
          .sort((a, b) => a.layoutMs - b.layoutMs);
        console.log({ n, ...list[2] });
        for (const r of list) {
          assert.equal(r.total, op === "折叠" ? n - 1 : n);
          if (n >= 200) assert.ok(r.mounted < 100);
        }
      }
      assert.equal((await read()).revision, initial.revision);
    },
    "2027-02-03",
  );
