import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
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
    Object.assign(p.rootTasks[0], { owner: "p0", start: "2027-01-27" });
    for (const t of p.rootTasks.slice(1))
      Object.assign(t, {
        owner: "p2",
        start: "2027-01-28",
        phaseDeadline: { id: "s3", advance: 0 },
      });
    Object.assign(p.rootTasks[3], {
      start: "2027-01-22",
      phaseDeadline: { id: "s2", advance: 0 },
    });
    p.rootTasks[1].predecessors = [{ id: "a", lag: 0 }];
    p.rootTasks.push({
      ...p.rootTasks[0],
      id: "e",
      name: "任务e",
      start: "2027-01-28",
      predecessors: [{ id: "c", lag: 0, type: "SS" }],
    });
    p.studio = { order: [..."abcde"], batches: [["b", "c", "d"]], fixed: [] };
  },
  async ({ page, dialog, btn, read }) => {
    await btn("折叠A批").click();
    await btn("全局").click();
    await dialog.getByLabel("只看相关连线").uncheck();
    const failed = [];
    for (const width of [976, 980, 1000]) {
      await page.setViewportSize({ width, height: 844 });
      const hits = await dialog.evaluate(async (root) => {
        for (let i = 0; i < 3; i++)
          await new Promise((r) => requestAnimationFrame(r));
        const label = [...root.querySelectorAll(".studioDeadline > span")].find(
          (x) => x.textContent.includes("1/31"),
        );
        if (!label) return [];
        const r = label.getBoundingClientRect();
        return [
          ...root.querySelectorAll("[data-studio-edge] path[transform]"),
        ].map((el) => {
          const q = new DOMPoint(0, -4).matrixTransform(el.getScreenCTM());
          return {
            hit:
              document
                .elementFromPoint(q.x, q.y)
                ?.closest("[data-studio-edge]") ===
              el.closest("[data-studio-edge]"),
            x: q.x,
            y: q.y,
            overlap:
              q.x >= r.left &&
              q.x <= r.right &&
              q.y >= r.top &&
              q.y <= r.bottom,
            rect: [r.x, r.y, r.right, r.bottom],
          };
        });
      });
      assert.equal(hits.length, 2);
      console.log(width, JSON.stringify(hits));
      if (hits.some((h) => h.overlap)) failed.push(width);
    }
    assert.equal((await read()).revision, 2);
    assert.deepEqual(failed, []);
  },
);
