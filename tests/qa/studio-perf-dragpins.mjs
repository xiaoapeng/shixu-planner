import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
// Desktop Chromium. Run in a built isolation copy with studio-wb-fixture.mjs.
// Arguments: rows, animation frames, maximum predecessors per task.
// Use WB_STRICT=1 to require zero stationary link rebuilds at the top edge.
// Measure script and task duration separately from wire-key instrumentation.
const n = Number(process.argv[2] || 260);
const id = (i) => (i === 0 ? "a" : "r" + i);
const frames = Number(process.argv[3] || 18);
const degree = Number(process.argv[4] || 10);
await studio(
  (p) => {
    p.to = "2027-01-31";
    p.rootTasks = Array.from({ length: n }, (_, i) => ({
      id: id(i),
      name: "工序" + String(i).padStart(4, "0"),
      owner: "p" + (i % 8),
      days: 0.01,
      rate: 0.01,
      start: "2027-01-11",
      predecessors: Array.from({ length: Math.min(i, degree) }, (_, j) => ({
        id: id(i - j - 1),
        type: "FF",
        lag: 0,
      })),
    }));
  },
  async ({ page, read }) => {
    const rev = (await read()).revision;
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Performance.enable");
    const metrics = async () =>
      Object.fromEntries(
        (await cdp.send("Performance.getMetrics")).metrics.map((m) => [
          m.name,
          m.value,
        ]),
      );
    const frameWait = async (n) =>
      page.evaluate(async (n) => {
        while (n--) await new Promise(requestAnimationFrame);
      }, n);
    let extraKeys = 0;
    for (const only of [false, true]) {
      await page.evaluate((only) => {
        const view = document.querySelector(".studioView");
        const toggle = document.querySelector('[aria-label="只看相关连线"]');
        if (toggle.checked !== only) toggle.click();
        view.scrollTop = 0;
      }, only);
      await frameWait(4);
      const geo = await page.evaluate(() => {
        const r = document
          .querySelector('[data-studio-task="r3"] .studioPin')
          .getBoundingClientRect();
        const v = document.querySelector(".studioView").getBoundingClientRect();
        const x = r.x + r.width / 2,
          y = r.y + r.height / 2;
        return {
          x,
          y,
          midX: v.right - 128,
          midY: v.top + v.height / 2,
          top: v.top + 35,
          edges: document.querySelectorAll("[data-studio-edge]").length,
          from: document.elementFromPoint(x, y)?.className,
        };
      });
      assert.equal(
        geo.edges,
        only ? degree : (degree * (2 * n - 1 - degree)) / 2,
      );
      assert.equal(geo.from, "studioPin");
      await page.mouse.move(geo.x, geo.y);
      await page.evaluate(() =>
        document.addEventListener(
          "pointerdown",
          (e) => {
            window.realPointer = e.pointerId;
            window.realPin = e.target;
          },
          { once: true, capture: true },
        ),
      );
      await page.mouse.down();
      for (const mode of ["still", "top", "moving"]) {
        const edge = mode === "top",
          moving = mode === "moving";
        await page.mouse.move(geo.midX, edge ? geo.top : geo.midY);
        await frameWait(5);
        const before = await metrics();
        const measure = async (count) =>
          page.evaluate(
            async ({ frames, moving, geo, count }) => {
              const v = document.querySelector(".studioView"),
                svg = v.querySelector(".studioEdges");
              const path = svg.querySelector(".preview");
              const saved = JSON.stringify;
              let keys = 0,
                moves = 0,
                mutations = 0,
                scrolls = 0;
              const onMove = () => moves++,
                onScroll = () => scrolls++;
              let previewChanges = 0;
              const observer = new MutationObserver((rs) => {
                for (const r of rs)
                  if (r.target === path) previewChanges++;
                  else mutations++;
              });
              if (count) {
                observer.observe(svg, {
                  attributes: true,
                  childList: true,
                  subtree: true,
                });
                document.addEventListener("pointermove", onMove, true);
                v.addEventListener("scroll", onScroll);
                JSON.stringify = function (a, ...rest) {
                  if (
                    Array.isArray(a) &&
                    a.length === 2 &&
                    typeof a[1] === "string" &&
                    /^r\d+$/.test(a[1])
                  )
                    keys++;
                  return saved.call(this, a, ...rest);
                };
              }
              const initial = path?.getAttribute("d");
              const positions = new Set();
              for (let i = 0; i < frames; i++) {
                await new Promise(requestAnimationFrame);
                if (moving)
                  window.realPin.dispatchEvent(
                    new PointerEvent("pointermove", {
                      bubbles: true,
                      clientX: geo.midX + (i % 2 ? 1 : -1),
                      clientY: geo.midY,
                      pointerId: window.realPointer,
                      pointerType: "mouse",
                      isPrimary: true,
                      buttons: 1,
                    }),
                  );
                if (count) positions.add(v.scrollTop + "," + v.scrollLeft);
              }
              JSON.stringify = saved;
              document.removeEventListener("pointermove", onMove, true);
              v.removeEventListener("scroll", onScroll);
              observer.disconnect();
              return {
                previewChanges,
                keys,
                moves,
                scrolls,
                positions: positions.size,
                mutations,
                path: !!path,
                unchanged:
                  initial === svg.querySelector(".preview")?.getAttribute("d"),
              };
            },
            { frames, moving, geo, count },
          );
        await measure(false);
        const after = await metrics();
        const delta = (k) => +((after[k] - before[k]) * 1000).toFixed(1);
        await frameWait(3);
        const counts = await measure(true);
        console.log(
          JSON.stringify({
            n,
            frames,
            degree,
            only,
            mode,
            ms: delta("Timestamp"),
            task: delta("TaskDuration"),
            script: delta("ScriptDuration"),
            ...counts,
          }),
        );
        assert.ok(
          counts.path &&
            counts.positions === 1 &&
            !counts.scrolls &&
            counts.mutations === 0,
        );
        if (edge) extraKeys += counts.keys;
        if (moving)
          assert.ok(counts.moves === frames && counts.previewChanges > 0);
        else
          assert.ok(
            !counts.moves && counts.unchanged && !counts.previewChanges,
          );
      }
      await page.evaluate(() => window.dispatchEvent(new Event("blur")));
      await page.mouse.up();
      await frameWait(3);
    }
    assert.equal((await read()).revision, rev);
    if (process.env.WB_STRICT === "1")
      assert.equal(extraKeys, 0, "静止在滚动上限仍重复生成连线键");
  },
);
