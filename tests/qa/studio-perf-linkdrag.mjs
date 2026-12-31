// Desktop Chromium, in-memory SQLite. Run with and without long dependencies.
// E.g. node tests/qa/studio-perf-linkdrag.mjs 1000 8 3
// Durations help with local comparisons. Only deterministic checks gate a run.
import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";

const n = Number(process.argv[2] || 1000);
const degree = Number(process.argv[3] ?? 8);
const repeat = Number(process.argv[4] || 3);
const half = Math.floor(n / 2);
const id = (i) => (i ? "r" + i : "a");
assert.ok(half >= 24 && degree <= half);
await studio(
  (p) => {
    p.to = "2027-01-31";
    p.rootTasks = Array.from({ length: n }, (_, i) => ({
      id: id(i),
      name: "执行项" + i,
      owner: "p" + (i % 8),
      days: 0.01,
      rate: 0.01,
      start: i >= half ? "2027-01-20" : i === 0 ? "2027-01-04" : "2027-01-08",
      predecessors:
        i < half
          ? []
          : Array.from({ length: degree }, (_, j) => ({
              id: id((i + j) % half),
              type: "FS",
              lag: 0,
            })),
    }));
    p.studio = { order: p.rootTasks.map((t) => t.id), batches: [], fixed: [] };
  },
  async ({ page, row, btn, dialog, read }) => {
    const initial = (await read()).revision;
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Performance.enable");
    const metrics = async () =>
      Object.fromEntries(
        (await cdp.send("Performance.getMetrics")).metrics.map((m) => [
          m.name,
          m.value,
        ]),
      );
    const settle = (frames = 2) =>
      page.evaluate(async (frames) => {
        while (frames--) await new Promise(requestAnimationFrame);
      }, frames);
    const measure = async (label, fn) => {
      const before = await metrics();
      await fn();
      await settle();
      const after = await metrics();
      const delta = (k) => +((after[k] - before[k]) * 1000).toFixed(1);
      console.log(
        JSON.stringify({
          n,
          degree,
          label,
          elapsed: delta("Timestamp"),
          task: delta("TaskDuration"),
          script: delta("ScriptDuration"),
          style: delta("RecalcStyleDuration"),
          layout: delta("LayoutDuration"),
        }),
      );
    };
    const center = async (el) => {
      const box = await el.boundingBox();
      return [box.x + box.width / 2, box.y + box.height / 2];
    };
    const view = dialog.locator(".studioView");
    const count = () => dialog.locator("[data-studio-edge]").count();
    const edges = (n - half) * degree;
    await settle(4);
    assert.equal(await count(), edges);
    const source = await center(row("a").locator(".studioPin"));
    const first = await center(row("r1").locator(".studioBar"));
    const last = await center(row("r6").locator(".studioBar"));
    const marker = () =>
      dialog.locator(".studioRow.aim").getAttribute("data-studio-task");
    // A focus change can bring different arrows to the foreground. Count
    // unchanged distant lines removed on the first release, not timing noise.
    await page.evaluate(() => {
      window.movedEdges = 0;
      window.trackEdges = new MutationObserver((records) => {
        for (const rec of records)
          for (const el of rec.removedNodes)
            if (el.dataset?.studioEdge) window.movedEdges++;
      });
      window.trackEdges.observe(document.querySelector(".studioEdges"), {
        childList: true,
        subtree: true,
      });
    });
    for (let i = 0; i < repeat; i++) {
      await page.mouse.move(...source);
      await measure("begin", async () => {
        await page.mouse.down();
        await page.mouse.move(...first);
      });
      assert.equal(await marker(), "r1");
      await measure("sweep", async () => {
        await page.mouse.move(...last, { steps: 20 });
      });
      assert.equal(await marker(), "r6");
      assert.equal(await count(), edges);
      await measure("release", () => page.mouse.up());
      if (!i) await page.evaluate(() => window.trackEdges.disconnect());
      assert.equal(await count(), edges + 1);
      assert.equal(await dialog.locator(".studioRow.aim").count(), 0);
      await btn("撤销").click();
      await settle();
      assert.equal(await count(), edges);
    }
    // Repeated pointer coordinates in one target and movement between targets
    // should not have to fetch the data of an unrelated row each time.
    await page.mouse.move(...source);
    await page.mouse.down();
    await page.mouse.move(...first);
    await settle();
    await page.evaluate(() => {
      window.unrelatedReads = 0;
      const get = Map.prototype.get;
      window.restoreGet = () => {
        Map.prototype.get = get;
      };
      Map.prototype.get = function (k) {
        if (k === "r12") window.unrelatedReads++;
        return get.call(this, k);
      };
    });
    await page.mouse.move(...last, { steps: 20 });
    await settle();
    const reads = await page.evaluate(() => {
      window.restoreGet();
      return window.unrelatedReads;
    });
    const movedEdges = await page.evaluate(() => window.movedEdges);
    console.log({ reads, movedEdges });
    const edge = await view.evaluate(
      (v) => v.getBoundingClientRect().bottom - 53,
    );
    await measure("autoscroll", async () => {
      await page.mouse.move(last[0], edge);
      await page.waitForFunction(
        () => document.querySelector(".studioView").scrollTop > 200,
      );
      await page.mouse.move(...last);
    });
    const centerAfterScroll = await center(row("r9").locator(".studioBar"));
    await page.mouse.move(...centerAfterScroll);
    await settle();
    const hit = await page.evaluate(
      ([x, y]) =>
        document.elementFromPoint(x, y)?.closest("[data-studio-end]")?.dataset
          .studioEnd,
      centerAfterScroll,
    );
    assert.equal(hit, "r9");
    assert.equal(await marker(), hit);
    await page.mouse.up();
    await settle();
    assert.equal(await count(), edges + 1);
    assert.equal((await read()).revision, initial);
    await btn("预览更改").click();
    await btn("确认保存").click();
    await dialog.waitFor({ state: "hidden" });
    const saved = await read();
    assert.equal(saved.revision, initial + 1);
    const tasks = saved.data.projects[0].rootTasks;
    assert.deepEqual(
      tasks.find((t) => t.id === hit).predecessors.map((pred) => pred.id),
      ["a"],
    );
    assert.equal(
      tasks.reduce((sum, t) => sum + (t.predecessors?.length || 0), 0),
      edges + 1,
    );
    if (process.env.WB_STRICT === "1") {
      assert.equal(reads, 0, "拖动连线时重复查询无关任务");
      assert.ok(movedEdges <= 2 * degree, "松手不应重新插入无关连线");
    }
  },
);
