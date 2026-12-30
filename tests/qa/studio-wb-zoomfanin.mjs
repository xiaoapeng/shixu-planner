import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
process.env.WB_MOBILE = "1";
const results = [];
await studio(
  (p) => {
    const [a, b, c] = p.rootTasks;
    for (const item of [a, b])
      Object.assign(item, { owner: "p2", days: 0.5, start: "2027-01-29" });
    Object.assign(c, {
      owner: "p0",
      start: "2027-02-01",
      predecessors: [
        { id: "a", lag: 0 },
        { id: "b", lag: 0 },
      ],
    });
    p.studio = { order: [..."abcd"], fixed: [], batches: [["a", "b"], ["c"]] };
  },
  async ({ dialog, btn, page, read }) => {
    for (const fold of [false, true]) {
      if (fold) await btn("折叠A批").tap();
      await btn("全局").tap();
      const edges = dialog.locator("[data-studio-edge] .hit");
      const paths = await edges.evaluateAll((all) =>
        all.map((p, i) => {
          const n = p.getTotalLength(),
            m = p.getScreenCTM();
          let count = 0,
            pt;
          for (let d = 0; d <= n; d += 0.5) {
            const q = p.getPointAtLength(d).matrixTransform(m);
            if (document.elementFromPoint(q.x, q.y) === p) count++;
            if (!pt && d >= n / 2) pt = { x: q.x, y: q.y };
          }
          return {
            i,
            title: p.querySelector("title").textContent,
            count,
            total: Math.floor(n * 2) + 1,
            pt,
          };
        }),
      );
      console.log({ fold, paths });
      assert.equal(paths.length, 2);
      for (const path of paths) {
        await page.touchscreen.tap(path.pt.x, path.pt.y);
        const pair = dialog.locator(".studioPair");
        await pair.first().waitFor({ timeout: 1500 });
        const caption = (await pair.allInnerTexts()).join("\n");
        console.log({ fold, hit: path.title, caption: caption.slice(0, 64) });
        if (await pair.count()) await page.keyboard.press("Escape");
        results.push({
          fold,
          count: path.count,
          caption,
          source: path.title.split(" → ")[0],
        });
      }
    }
    assert.equal((await read()).revision, 2);
  },
);
assert.deepEqual(
  results.filter(
    (r) => !r.caption.includes(r.source) || !r.caption.includes("任务c"),
  ),
  [],
);
