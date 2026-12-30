import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const failed = [];
for (const type of ["FF", "SF"])
  await studio(
    (p) => {
      p.from = "2027-01-04";
      const [a, b] = p.rootTasks;
      Object.assign(a, {
        owner: "p2",
        start: type === "FF" ? "2027-01-08" : "2027-02-02",
        actual: "2027-02-02",
      });
      Object.assign(b, {
        owner: "p0",
        start: "2027-01-11",
        actual: "2027-02-01",
        predecessors: [{ id: "a", type, lag: 0 }],
      });
    },
    async ({ dialog, btn, read }) => {
      const month = dialog.getByLabel("排期月份");
      const edges = dialog.locator("[data-studio-edge]");
      assert.equal(await month.inputValue(), "2027-02");
      assert.equal(await edges.count(), 1);
      await btn("1 项需核对").click();
      const risk = dialog
        .locator(".studioListBtn")
        .filter({ hasText: "任务b" });
      console.log(type, await risk.innerText());
      await risk.click();
      await risk.waitFor({ state: "hidden" });
      const result = await dialog.evaluate((root) => ({
        edges: root.querySelectorAll("[data-studio-edge]").length,
        focus: document.activeElement.textContent,
        days: [...root.querySelectorAll("[data-studio-day]")].map(
          (e) => e.dataset.studioDay,
        ),
      }));
      console.log({
        type,
        month: await month.inputValue(),
        focus: result.focus.slice(0, 40),
        edges: result.edges,
      });
      if (!result.days.includes("2027-02-01") || result.edges !== 1)
        failed.push(type);
      assert.equal((await read()).revision, 2);
    },
    "2027-02-04",
  );
assert.deepEqual(failed, []);
