import { studio } from "./studio-wb-fixture.mjs";
import assert from "node:assert/strict";
const n = +(process.argv[2] || 360),
  batch = +(process.argv[3] || 24),
  first = +(process.argv[4] || 4);
const date = (d) =>
  new Date(Date.UTC(2027, 0, 4 + 7 * d)).toISOString().slice(0, 10);
const id = (i) => (i ? "u" + i : "a");
const degree = Number(process.env.DEGREE ?? 1);
const m = Number(process.env.MARKS ?? 40);
await studio(
  (p) => {
    p.from = date(0);
    p.to = date(12 * batch);
    p.phases = Array.from({ length: batch + 1 }, (_, i) => ({
      id: "s" + i,
      date: date(i * 12),
      name: "阶段" + i,
      color: i % 3,
    }));
    p.marks = Array.from({ length: m }, (_, i) => ({
      id: "m" + i,
      date: date(Math.floor((12 * batch * i) / m)),
      name: "验收节点" + i,
      color: i % 3,
    }));
    p.rootTasks = Array.from({ length: n }, (_, i) => {
      const idx = i - first;
      const pred =
        idx < 0
          ? []
          : idx < batch
            ? [{ id: id(i % first), type: "FF", lag: 0 }]
            : Array.from({ length: degree }, (_, j) => ({
                id: id(first + ((idx + j) % batch)),
                type: "FF",
                lag: 0,
              }));
      return {
        id: id(i),
        name: "执行项" + String(i).padStart(4, "0"),
        owner: idx >= 0 && idx < batch ? "p0" : "p" + (i % 8),
        days: 0.01,
        rate: 0.01,
        start: date(idx < 0 ? 0 : 12 * (idx % batch) + 11),
        predecessors: degree ? pred : [],
        ...(idx >= 0 && idx < batch
          ? { phaseDeadline: { id: "s" + idx, advance: 0 } }
          : {}),
      };
    });
    p.studio = {
      order: p.rootTasks.map((t) => t.id),
      batches: [p.rootTasks.slice(first, first + batch).map((t) => t.id)],
      fixed: [],
    };
  },
  async ({ page, read, dialog, btn, row }) => {
    const initial = await read();
    const frame = (n = 5) =>
      page.evaluate(async (count) => {
        while (count--) await new Promise(requestAnimationFrame);
      }, n);
    await page.setViewportSize({ width: 844, height: 840 });
    await btn("折叠A批").click();
    await btn("全局").click();
    await row("a").locator(".studioName").click();
    const view = dialog.locator(".studioView");
    const cdp = await page.context().newCDPSession(page);
    const layouts = [];
    cdp.on("Tracing.dataCollected", ({ value }) => {
      for (const item of value) {
        if (item.name === "UpdateLayoutTree" && item.dur)
          layouts.push([
            item.args?.elementCount ?? item.args?.endData?.elementCount,
            item.dur,
          ]);
      }
    });
    for (const only of [false, true, false]) {
      await dialog.getByLabel("只看相关连线").setChecked(only);
      await view.evaluate((el) => (el.scrollTop = 2000));
      await frame();
      const edges = await dialog.locator("[data-studio-edge]").count();
      layouts.length = 0;
      await cdp.send("Tracing.start", {
        categories:
          "devtools.timeline,disabled-by-default-devtools.timeline.invalidationTracking",
        transferMode: "ReportEvents",
      });
      await view.evaluate(async (el) => {
        for (let i = 0; i < 3; i++) {
          el.scrollTop += 464;
          for (let j = 0; j < 6; j++) await new Promise(requestAnimationFrame);
        }
      });
      await frame();
      const done = new Promise((resolve) =>
        cdp.once("Tracing.tracingComplete", resolve),
      );
      await cdp.send("Tracing.end");
      await done;
      console.log(JSON.stringify({ only, edges, layouts }));
    }
    await cdp.detach();
    assert.equal((await read()).revision, initial.revision);
  },
);
