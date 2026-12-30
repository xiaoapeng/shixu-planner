import { studio } from "./studio-wb-fixture.mjs";
import assert from "node:assert/strict";
import { schedule } from "../../src/domain/plan.ts";
await studio(
  (p) => {
    const [a, b] = p.rootTasks;
    Object.assign(a, {
      days: 1.2,
      start: "2027-01-04",
      delivery: {
        unit: "work",
        testDays: 2,
        strategy: "custom",
        repair: 0.2,
        profile: [0, 0.2],
      },
    });
    b.start = "2027-01-05";
    b.predecessors = [{ id: "a", lag: 0, gate: "release" }];
    const plan = schedule(a, {});
    console.log("准出", plan.release, "交付", plan.end);
    assert.equal(plan.release, "2027-01-04");
    assert.equal(plan.end, "2027-01-06");
  },
  async ({ dialog, btn }) => {
    const start = await dialog
      .locator("[data-studio-edge] circle")
      .evaluate((el) => el.getBoundingClientRect().x + 3);
    const day = await dialog.locator("[data-studio-day]").evaluateAll(
      (els, x) =>
        els.find((el) => {
          const r = el.getBoundingClientRect();
          return x >= r.left && x < r.right;
        })?.dataset.studioDay,
      start,
    );
    await btn("依赖 1").click();
    console.log(day, await dialog.locator(".studioPair").innerText());
    assert.equal(day, "2027-01-04");
  },
);
