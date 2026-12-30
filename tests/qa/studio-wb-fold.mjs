import { withGroup } from "./whitebox-group.mjs";
import { sample } from "../../src/domain/sample.ts";
import assert from "node:assert/strict";
// Chromium, loopback SQLite only. Set WB_MOBILE=1 for touch and rotation.
const mobile = process.env.WB_MOBILE === "1";
await withGroup(async ({ page, group, url, api, read }) => {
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
    rootTasks: Array.from({ length: 1000 }, (_, i) => ({
      id: "t" + i,
      name: "执行项" + i,
      owner: i >= 200 && i < 600 ? "p0" : "",
      start: "",
      rate: 1,
      days: 0.1,
    })),
  });
  const order = p.rootTasks.map((t) => t.id);
  p.studio = { order, batches: [order.slice(200, 600)], fixed: [] };
  await api("save", {
    group,
    revision: (await read()).revision,
    data,
    action: "隔离测试",
    phaseDependencies: true,
    phaseDeadlines: true,
    studio: true,
  });
  const { revision } = await read();
  page.setDefaultTimeout(8000);
  await page.clock.setFixedTime(new Date("2026-12-30T04:00:00Z"));
  await page.goto(url + "/?" + new URLSearchParams({ group, project: p.id }));
  if (mobile)
    await page.getByRole("button", { name: "排期工具", exact: true }).tap();
  await page
    .getByRole("button", { name: "沉浸排期", exact: true })
    .click({ timeout: 20000 });
  const dialog = page.locator(".planningStudio"),
    viewport = dialog.locator(".studioView");
  const settle = () =>
    page.evaluate(
      () =>
        new Promise((done) =>
          requestAnimationFrame(() =>
            requestAnimationFrame(() => requestAnimationFrame(() => done())),
          ),
        ),
    );
  const jump = async (index) => {
    await viewport.evaluate((e, index) => {
      const h = e.querySelector(".studioRow").offsetHeight;
      e.scrollTop =
        e.querySelector(".studioHead").offsetHeight +
        index * h -
        e.clientHeight / 2;
    }, index);
    await settle();
  };
  // Never use Playwright's click to verify visibility. It scrolls the target into view.
  const control = dialog.locator(".studioBlock button+button");
  const inspect = () =>
    control.evaluate((button) => {
      const rect = button.getBoundingClientRect();
      const x = rect.x + rect.width / 2,
        y = rect.y + rect.height / 2;
      const view = button.closest(".studioView"),
        bounds = view.getBoundingClientRect();
      return {
        label: button.getAttribute("aria-label"),
        hit: button.contains(document.elementFromPoint(x, y)),
        top: Math.round(rect.top),
        scroll: view.scrollTop,
        center: document
          .elementFromPoint(bounds.x + 110, bounds.y + bounds.height / 2)
          ?.closest(".studioRow")?.dataset.studioTask,
      };
    });
  const failures = [];
  const toggle = async (expected) => {
    assert.equal((await inspect()).hit, true, "测试前应能直接点中批次开关");
    if (mobile) await control.tap();
    else await control.click();
    await settle();
    // Allow an animated scroll to settle before reporting a missing target.
    if (!(await inspect()).hit) await page.waitForTimeout(600);
    const result = await inspect();
    console.log(page.viewportSize(), result);
    assert.equal(result.label, expected);
    if (!result.hit) failures.push({ ...page.viewportSize(), ...result });
    return result.hit;
  };
  await viewport.waitFor();
  for (const [width, height] of mobile
    ? [
        [390, 844],
        [320, 568],
        [812, 375],
      ]
    : [[1280, 800]]) {
    await page.setViewportSize({ width, height });
    await settle();
    // Scroll to the middle of the 400-item batch starting at zero-based row 200.
    await jump(400);
    const visible = await toggle("展开A批");
    // Recover only after recording a failure, so both directions are exercised.
    if (!visible) await jump(200.5);
    await toggle("折叠A批");
    await jump(998);
    await dialog.locator('[data-studio-task="t999"] .studioPick').waitFor();
  }
  assert.equal((await read()).revision, revision);
  assert.deepEqual(failures, [], "折叠或展开后应能直接点中同一批次的开关");
});
