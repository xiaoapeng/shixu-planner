// Run after build:portable in a separate SHIXU_STAGE with Chromium.
// All plans and accounts are synthetic. withGroup starts a loopback in-memory SQLite server.
import assert from "node:assert/strict";
import { withGroup } from "./whitebox-group.mjs";
import { sample } from "../../src/domain/sample.ts";
import { add } from "../../src/domain/plan.ts";
// STUDIO_DAYS=10 doubles the background work per task.
// STUDIO_ROWS=1000 exercises rendering. STUDIO_SPLIT=1 compares 1 vs 8 batches.
// STUDIO_LOCAL_FS=1 adds a single internal dependency per background project.
// STUDIO_SHARED=1 shares one non-candidate across projects, outside the moved batch.
const externalFS = process.env.STUDIO_EXTERNAL_FS === "1";
const shared = process.env.STUDIO_SHARED === "1";
const localFS = process.env.STUDIO_LOCAL_FS === "1";
const compareBatches = process.env.STUDIO_SPLIT === "1";
const activeRows = compareBatches ? 16 : Number(process.env.STUDIO_ROWS || 8);
assert.ok(compareBatches || activeRows === 8 || activeRows === 1000);
const duration = Number(process.env.STUDIO_DAYS || 5);
assert.ok(duration === 5 || duration === 10);
const day = "2026-12-30";
function synthetic(otherCount) {
  const data = sample(),
    p = data.projects[0];
  data.calendar = {};
  data.projects = [p];
  Object.assign(p, {
    from: "2027-01-01",
    to: "2027-12-31",
    features: [],
    marks: [],
    phases: [],
    rootTasks: Array.from({ length: activeRows }, (_, i) => ({
      id: "t" + i,
      name: "选中" + i,
      owner: "",
      start: "",
      rate: 1,
      days: 1,
    })),
  });
  if (shared) p.rootTasks.at(-1).owner = "p7";
  // Each background member works 50 weeks without overlapping the first 5 candidates.
  const staff = duration * 10;
  for (let i = 0; i < staff; i++)
    data.people.push({
      id: "u" + i,
      name: "成员" + i,
      color: i % 8,
      role: "开发",
      rate: 1,
      windows: [],
    });
  for (let i = 0; i < otherCount; i++) {
    data.projects.push({
      ...p,
      id: "bg" + i,
      name: "背景" + i,
      rootTasks: Array.from({ length: 250 }, (_, j) => ({
        id: "bg" + i + "-" + j,
        name: "后台" + j,
        ...(externalFS && i % 2 === 1 && j === 0
          ? {
              predecessors: [{ id: "bg" + (i - 1) + "-0", type: "FS", lag: 0 }],
            }
          : {}),
        ...(localFS && j === staff
          ? { predecessors: [{ id: "bg" + i + "-0", type: "FS", lag: 0 }] }
          : {}),
        owner: shared && !j ? "p7" : "u" + ((i * 250 + j) % staff),
        start: add(
          "2027-01-04",
          7 * (duration / 5) * Math.floor((i * 250 + j) / staff),
        ),
        days: duration,
        rate: 1,
      })),
    });
  }
  return data;
}
const scenarios = compareBatches
  ? [
      { count: 10, batches: 1 },
      { count: 10, batches: 8 },
    ]
  : [
      { count: 0, batches: 0 },
      { count: 10, batches: 0 },
    ];
for (const { count, batches } of scenarios)
  await withGroup(async ({ page, url, group, seed, read, api }) => {
    const data = synthetic(count);
    if (batches) {
      const project = data.projects[0],
        tasks = project.rootTasks;
      tasks.forEach((task, i) => {
        if (batches === 1 ? i >= 8 : i % 2 === 1) task.owner = "p7";
      });
      project.features = [
        { id: "f", name: "联合", color: 0, description: "", tasks },
      ];
      delete project.rootTasks;
    }
    await seed(data);
    const { revision } = await read();
    page.setDefaultTimeout(20000);
    await page.clock.setFixedTime(new Date(day + "T04:00:00Z"));
    await page.goto(
      url + "/?" + new URLSearchParams({ group, project: data.projects[0].id }),
    );
    const dialog = page.getByRole("dialog", { name: "沉浸排期", exact: true });
    const button = (name, root = dialog) =>
      root.getByRole("button", { name, exact: true });
    const row = (i) => dialog.locator('[data-studio-task="t' + i + '"]');
    const dayCell = (i) => dialog.locator("[data-studio-day]").nth(i);
    const center = async (el) => {
      const box = await el.boundingBox();
      assert.ok(box);
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    };
    const down = async (el) => {
      const { x, y } = await center(el);
      await page.mouse.move(x, y);
      await page.mouse.down();
    };
    const sampleStart = () =>
      page.evaluate(() => {
        window.perfStart = performance.now();
        window.longTasks = [];
        window.observer = new PerformanceObserver((list) => {
          for (const e of list.getEntries())
            if (e.startTime >= window.perfStart)
              window.longTasks.push(Math.round(e.duration));
        });
        window.observer.observe({ type: "longtask" });
      });
    const sampleEnd = async (phase) => {
      const ms = await page.evaluate(() =>
        Math.round(performance.now() - window.perfStart),
      );
      await page.waitForTimeout(100);
      const longTasks = await page.evaluate(() => {
        window.observer.disconnect();
        return window.longTasks;
      });
      console.log(
        JSON.stringify({
          count,
          duration,
          activeRows,
          localFS,
          externalFS,
          shared,
          batches,
          phase,
          ms,
          longTasks,
        }),
      );
    };
    const openButton = button("沉浸排期", page);
    await openButton.waitFor();
    await page.waitForTimeout(250);
    await sampleStart();
    await openButton.click();
    await row(0).waitFor();
    await sampleEnd("open");
    assert.equal(
      await dialog.locator("[data-studio-task]").count(),
      activeRows,
    );
    console.log(
      JSON.stringify({
        count,
        activeRows,
        domNodes: await dialog.locator("*").count(),
      }),
    );
    if (batches) {
      await button("选特性").click();
      await dialog.locator(".studioFeature input").check();
      await sampleStart();
      await button("选择未指派项").click();
      await dialog.locator(".studioAssignRow:enabled").first().waitFor();
      console.log(
        JSON.stringify({
          batches,
          firstEnabledMs: await page.evaluate(() =>
            Math.round(performance.now() - window.perfStart),
          ),
        }),
      );
    } else {
      await down(row(0).locator(".studioPick"));
      const end = await center(row(2).locator(".studioPick"));
      await page.mouse.move(end.x, end.y);
      await sampleStart();
      await page.mouse.up();
    }
    await page.waitForFunction(() => {
      const result = document.querySelectorAll(".studioAssignFit strong");
      return (
        result.length === 5 &&
        [...result].every((el) => el.textContent.includes("预计"))
      );
    });
    await sampleEnd("pick-5");
    if (batches) {
      assert.deepEqual(
        await dialog.locator(".studioAssignFit strong").allTextContents(),
        Array(5).fill("预计 1/12 完成"),
      );
    }
    await button("分给林晓").click();
    await row(0).locator(".studioBar.ghost").waitFor();
    if (batches) {
      assert.equal(await dialog.locator(".studioHandle").count(), batches);
      assert.equal((await read()).revision, revision);
      return;
    }
    const columns = await Promise.all(
      Array.from({ length: 9 }, (_, i) => center(dayCell(i + 2))),
    );
    const rows = await Promise.all(
      Array.from({ length: 8 }, (_, i) => center(row(i))),
    );
    const handle = dialog.locator(".studioHandle").first();
    await down(handle);
    await sampleStart();
    for (const { x } of columns) await page.mouse.move(x, rows[0].y);
    await dayCell(10).and(dialog.locator(".aim")).waitFor();
    await sampleEnd("horizontal-9");
    const settle = () =>
      page.evaluate(
        () =>
          new Promise((done) =>
            requestAnimationFrame(() => requestAnimationFrame(() => done())),
          ),
      );
    await sampleStart();
    for (let i = 1; i <= 7; i++)
      await page.mouse.move(columns.at(-1).x, rows[0].y + i);
    await settle();
    await sampleEnd("same-date-same-row-7");
    await sampleStart();
    for (const { y } of rows.slice(1))
      await page.mouse.move(columns.at(-1).x, y);
    await settle();
    await sampleEnd("same-date-7");
    await page.mouse.up();
    await row(0).locator(".studioBar:not(.ghost)").waitFor();
    for (let i = 0; i < 15; i++) {
      await dayCell(2 + (i % 5)).click();
      await button("按余量重排").click();
    }
    const expected = await dayCell(6).getAttribute("data-studio-day");
    assert.equal(await dialog.getByLabel("批次起点").inputValue(), expected);
    const latest = await read();
    assert.equal(latest.revision, revision);
    latest.data.projects[0].name = "改名项目";
    await api("save", {
      group,
      revision,
      data: latest.data,
      action: "隔离改名",
      phaseDependencies: true,
      phaseDeadlines: true,
      studio: true,
    });
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await button("核对新版本").click();
    await sampleStart();
    await button("重算并核对").click();
    await dialog.getByText(/已按最新版本重算/).waitFor();
    await sampleEnd("replay-17");
    assert.equal(await dialog.getByLabel("批次起点").inputValue(), expected);
    await button("退出沉浸排期").click();
    await button("保留并退出").click();
    await dialog.waitFor({ state: "hidden" });
    await sampleStart();
    await button("沉浸排期", page).click();
    await dialog.getByText(/已恢复本标签页/).waitFor();
    await sampleEnd("restore-17");
    assert.equal(await dialog.getByLabel("批次起点").inputValue(), expected);
    assert.equal((await read()).revision, revision + 1);
  });
