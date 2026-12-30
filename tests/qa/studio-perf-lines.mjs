// Run against a separate portable build with Chromium. Optional cases: 0 1 4 8 short.
// Measures current timings only. No absolute time thresholds depend on the machine.
import assert from "node:assert/strict";
import { withGroup } from "./whitebox-group.mjs";
import { sample } from "../../src/domain/sample.ts";

const days = ["04", "05", "06", "07", "08", "18", "19", "20", "21", "22"];
function fixture(degree, short) {
  const data = sample(),
    p = data.projects[0];
  data.calendar = {};
  data.projects = [p];
  const ids = Array.from({ length: 1000 }, (_, i) => "t" + i);
  // In each block the first half are sources, the second half are targets.
  // Both layouts keep the same dates, fan-in, fan-out and total number of edges.
  const half = short ? 10 : 500;
  const rootTasks = ids.map((id, i) => {
    const offset = i % (2 * half);
    const target = offset >= half;
    const task = {
      id,
      name: "执行" + i,
      owner: i === 0 ? "p0" : "",
      start: "2027-01-" + days[(i % 5) + (target ? 5 : 0)],
      rate: 1,
      days: 1,
    };
    if (target && degree)
      task.predecessors = Array.from({ length: degree }, (_, j) => ({
        id: ids[i - offset + ((offset + j) % half)],
        type: "FS",
        lag: 0,
      }));
    return task;
  });
  Object.assign(p, {
    from: "2027-01-01",
    to: "2027-01-31",
    features: [],
    marks: [],
    phases: [],
    rootTasks,
  });
  return data;
}

const cases = process.argv.slice(2);
for (const scenario of cases.length ? cases : ["0", "1", "4", "8", "short"]) {
  assert.ok(
    ["0", "1", "4", "8", "short"].includes(scenario),
    "请选择 0、1、4、8 或 short",
  );
  const short = scenario === "short",
    degree = short ? 8 : Number(scenario);
  await withGroup(async ({ page, group, url, seed, read }) => {
    const data = fixture(degree, short);
    await seed(data);
    const { revision } = await read();
    page.setDefaultTimeout(30000);
    await page.clock.setFixedTime(new Date("2026-12-30T04:00:00Z"));
    await page.goto(
      url + "/?" + new URLSearchParams({ group, project: data.projects[0].id }),
    );
    const dialog = page.locator(".planningStudio"),
      view = dialog.locator(".studioView"),
      actor = dialog.locator('[data-studio-task="t0"] .studioBar'),
      filter = dialog.getByText("只看相关连线", { exact: true });
    const settle = async () =>
      page.evaluate(
        () =>
          new Promise((f) =>
            requestAnimationFrame(() => requestAnimationFrame(() => f())),
          ),
      );
    const start = async () =>
      page.evaluate(() => {
        const run = (window.lineSample = {
          start: performance.now(),
          durations: [],
        });
        run.observer = new PerformanceObserver((list) => {
          for (const e of list.getEntries())
            if (e.startTime >= run.start && e.startTime < (run.end ?? Infinity))
              run.durations.push(Math.round(e.duration));
        });
        run.observer.observe({ type: "longtask" });
      });
    const end = async (stage) => {
      await settle();
      await page.evaluate(() => {
        window.lineSample.end = performance.now();
      });
      // Drain the observer without counting the wait in the elapsed time.
      await page.waitForTimeout(100);
      const result = await page.evaluate(() => {
        const { observer, durations, start, end } = window.lineSample;
        observer.disconnect();
        const q = (s) =>
          document.querySelectorAll(".planningStudio " + s).length;
        return {
          ms: Math.round(end - start),
          edges: q("[data-studio-edge]"),
          bad: q("[data-studio-edge].danger"),
          dom: q("*"),
          longTasks: durations.length,
          maxLongMs: Math.max(0, ...durations),
        };
      });
      console.log(JSON.stringify({ scenario, stage, ...result }));
      assert.equal(result.bad, 0);
      return result;
    };
    const center = async (el) => {
      const b = await el.boundingBox();
      assert.ok(b);
      return { x: b.x + b.width / 2, y: b.y + b.height / 2, w: b.width };
    };
    const open = await center(
      page.getByRole("button", { name: "沉浸排期", exact: true }),
    );
    await page.waitForTimeout(450);
    await start();
    await page.mouse.click(open.x, open.y);
    await actor.waitFor();
    const initial = await end("open");
    assert.equal(initial.edges, degree * 500);
    const drag = async (label) => {
      const a = await center(actor),
        cell = await center(dialog.locator("[data-studio-day]").first());
      await page.mouse.move(a.x, a.y);
      await page.mouse.down();
      await start();
      for (let k = 1; k <= 6; k++) await page.mouse.move(a.x + k * cell.w, a.y);
      await end("drag-" + label);
      assert.equal(
        await dialog
          .locator(".studioDays .aim")
          .getAttribute("data-studio-day"),
        "2027-01-12",
      );
      await page.keyboard.press("Escape");
      await page.mouse.up();
      await settle();
      await actor.waitFor();
      assert.ok(Math.abs((await center(actor)).x - a.x) < 2);
    };
    const scroll = async (label) => {
      await start();
      await view.evaluate(async (el) => {
        const height = el.querySelector(".studioRow").offsetHeight;
        for (let i = 1; i <= 6; i++) {
          el.scrollTop = height * i * 12;
          await new Promise((f) =>
            requestAnimationFrame(() => requestAnimationFrame(() => f())),
          );
        }
      });
      await end("scroll-" + label);
      await view.evaluate((el) => (el.scrollTop = 0));
      await settle();
      await page.waitForTimeout(100);
    };
    await drag("all");
    await scroll("all");
    if (degree) {
      const b = await center(filter);
      await start();
      await page.mouse.click(b.x, b.y);
      const filtered = await end("filter");
      assert.equal(filtered.edges, degree);
      await drag("related");
      await scroll("related");
    }
    assert.equal((await read()).revision, revision);
  });
}
