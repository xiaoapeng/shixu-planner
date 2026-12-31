import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";

// Measure selection feedback and the final count separately. Timings depend
// on the browser and machine; only the selected scope and result are asserted.
const dates = [4, 5, 6, 7, 8, 11, 12, 13, 14, 15, 18, 19];
for (const spread of [false, true]) {
  await studio(
    (p, data) => {
      data.people = Array.from({ length: 150 }, (_, i) => ({
        id: "u" + i,
        name: "开发" + i,
        role: "研发",
        rate: 1,
        color: 0,
        windows: [],
      }));
      p.rootTasks = Array.from({ length: 1000 }, (_, i) => {
        const day = dates[spread ? Math.floor(i / 10) : 0];
        return {
          id: i ? "t" + i : "a",
          name: "任务" + i,
          owner: i < 120 ? "u" + i : "",
          start: i < 120 ? "2027-01-" + String(day).padStart(2, "0") : "",
          days: 0.1,
          rate: 0.1,
        };
      });
    },
    async ({ row, page, dialog, read }) => {
      const view = dialog.locator(".studioView");
      const keep = dialog.locator(".studioKeep");
      const samples = [];
      for (let i = 0; i < 3; i++) {
        await view.evaluate((el) => (el.scrollTop = 0));
        await row("a").locator(".studioPick").click();
        await dialog.locator(".studioKeep:enabled").waitFor();
        const height = await row("a").evaluate(
          (el) => el.getBoundingClientRect().height,
        );
        await view.evaluate((el, h) => (el.scrollTop = 116 * h), height);
        const target = row("t119").locator(".studioPick");
        await target.evaluate((el) => {
          el.addEventListener(
            "click",
            () => {
              const start = performance.now();
              let first;
              const obs = new MutationObserver(() => {
                const label = document.querySelector(
                  ".studioAssignSummary",
                )?.textContent;
                if (!label?.startsWith("120 项")) return;
                first ??= performance.now();
                const count =
                  document.querySelector(".studioKeep")?.textContent;
                if (!count?.startsWith("可保期 ")) return;
                obs.disconnect();
                window.selectionTiming = {
                  firstMs: Math.round(first - start),
                  resultMs: Math.round(performance.now() - start),
                  count,
                };
              });
              window.selectionTiming = null;
              obs.observe(document.body, {
                childList: true,
                subtree: true,
                characterData: true,
              });
            },
            { once: true, capture: true },
          );
        });
        await target.click({ modifiers: ["Shift"] });
        await page.waitForFunction(() => !!window.selectionTiming, null, {
          timeout: 30000,
        });
        const sample = await page.evaluate(() => window.selectionTiming);
        assert.equal(sample.count, spread ? "可保期 150 人" : "可保期 0 人");
        samples.push(sample);
        await page.keyboard.press("Escape");
        await keep.waitFor({ state: "hidden" });
      }
      console.log({ spread, samples });
      assert.equal((await read()).revision, 2);
    },
  );
}
