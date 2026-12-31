// Isolated desktop timeline. Cross eight linked names with real mouse movement
// and native focus changes. WB_STRICT=1 checks DOM work, never wall time.
import assert from "node:assert/strict";
import { sample } from "../../src/domain/sample.ts";
import { withGroup } from "./whitebox-group.mjs";

for (const n of (process.env.TIMELINE_ROWS || "60 1000 2500")
  .split(" ")
  .map(Number)) {
  await withGroup(async ({ page, url, group, seed, read }) => {
    const data = sample();
    const project = data.projects[0];
    data.projects = [project];
    data.calendar = {};
    project.features = [
      {
        id: "set",
        name: "验收样例",
        color: 1,
        tasks: Array.from({ length: n }, (_, i) => ({
          id: "item" + i,
          name: "任务" + i,
          days: 1,
          rate: 1,
          owner: "",
          start: i % 2 ? "2027-01-08" : "2027-01-06",
          ...(i % 2 && {
            predecessors: [{ id: "item" + (i - 1), type: "FS", lag: 0 }],
          }),
        })),
      },
    ];
    await seed(data);
    const revision = (await read()).revision;
    await page.setViewportSize({ width: 1440, height: 1080 });
    await page.goto(
      url + "/?" + new URLSearchParams({ group, project: project.id }),
    );
    await page.locator(".dependencyLines").waitFor({ state: "attached" });
    await page.locator(".segments button").filter({ hasText: /^全局$/ }).click();
    const frames = () =>
      page.evaluate(
        () =>
          new Promise((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
          ),
      );
    await frames();
    const matrix = page.locator(".sheet .matrix");
    const points = await matrix.evaluate((el) => {
      const buttons = Array.from(el.querySelectorAll(".childName")).slice(0, 8);
      const stats = { scans: 0, hoverQueries: 0, visits: 0 };
      const query = el.querySelector,
        all = el.querySelectorAll;
      el.querySelectorAll = function (selector) {
        const found = all.call(this, selector);
        if (
          selector.includes("data-rel-row") &&
          selector.includes("data-rel-phase")
        ) {
          stats.scans++;
          stats.visits += found.length;
        }
        return found;
      };
      el.querySelector = function (selector) {
        if (selector.includes("data-rel-row") && selector.includes(":hover"))
          stats.hoverQueries++;
        return query.call(this, selector);
      };
      el.timelineStats = stats;
      el.timelineButtons = buttons;
      return buttons.map((b) => {
        const r = b.getBoundingClientRect();
        return [r.x + r.width / 2, r.y + r.height / 2];
      });
    });
    assert.equal(points.length, 8);
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Performance.enable");
    const stats = async () =>
      Object.fromEntries(
        (await cdp.send("Performance.getMetrics")).metrics.map((m) => [
          m.name,
          m.value,
        ]),
      );
    const wires = page.locator(".dependencyLines g");
    const work = [];
    for (const mode of ["hover", "focus"]) {
      await page.mouse.move(0, 0);
      const move = (i) =>
        mode === "hover"
          ? page.mouse.move(...points[i])
          : matrix.evaluate(
              (el, index) => el.timelineButtons[index].focus(),
              i,
            );
      await move(7);
      await wires.first().waitFor({ state: "attached" });
      await frames();
      const baseline = await matrix.evaluate((el) => el.timelineStats);
      const start = await stats();
      for (let k = 0; k < 32; k++) {
        await move(k % 8);
        if (mode === "focus")
          await page.evaluate(() => new Promise(requestAnimationFrame));
      }
      await frames();
      const end = await stats();
      const ms = (name) => +((end[name] - start[name]) * 1000).toFixed(1);
      const counts = await matrix.evaluate((el) => el.timelineStats);
      const diff = (name) => counts[name] - baseline[name];
      assert.equal(await wires.count(), 1);
      work.push(diff("visits"));
      console.log(
        JSON.stringify({
          n,
          mode,
          scans: diff("scans"),
          visits: diff("visits"),
          hoverQueries: diff("hoverQueries"),
          scriptMs: ms("ScriptDuration"),
          taskMs: ms("TaskDuration"),
          styleMs: ms("RecalcStyleDuration"),
          layoutMs: ms("LayoutDuration"),
        }),
      );
    }
    // Folding mounts new rows. A cached map must not draw to detached ones.
    const groupName = page.locator('[data-rel-row="set"] .featureName');
    await groupName.click();
    await frames();
    assert.equal(await wires.count(), 0);
    await groupName.click();
    await page.locator('[data-rel-row="item2"] .childName').hover();
    await wires.first().waitFor({ state: "attached" });
    const path = await wires.locator("path").first().getAttribute("d");
    await page.locator('[data-rel-row="item4"] .childName').focus();
    await frames();
    assert.notEqual(
      await wires.locator("path").first().getAttribute("d"),
      path,
    );
    assert.equal((await read()).revision, revision);
    if (n === 60) {
      // Remove a linked endpoint on a second client. The focused source still
      // exists and must pick up new links without moving the mouse.
      const tasks = project.features[0].tasks;
      const [removed] = tasks.splice(5, 1);
      await seed(data);
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      await page
        .locator('[data-rel-row="item5"]')
        .waitFor({ state: "detached" });
      await frames();
      assert.equal(await wires.count(), 0);
      tasks.splice(5, 0, { ...removed, id: "new", start: "2027-01-11" });
      await seed(data);
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      await page.locator('[data-rel-row="new"]').waitFor({ state: "attached" });
      await frames();
      assert.equal(await wires.count(), 1);
      assert.equal(
        await page.evaluate(
          () =>
            document.activeElement.closest("[data-rel-row]")?.dataset.relRow,
        ),
        "item4",
      );
      assert.equal((await read()).revision, revision + 2);
    }
    if (process.env.WB_STRICT === "1")
      assert.deepEqual(work, [0, 0], "布局不变时跨行不应反复扫描全部依赖节点");
  });
}
