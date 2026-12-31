import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";

// Time the click in the browser, excluding Playwright's wait for the button.
// First frame and ready frame both start at the same selection click.
async function measure({ btn, dialog, page }) {
  await btn("选特性").click();
  await dialog.locator(".studioFeature input").check();
  const select = btn("选择未指派项");
  await select.evaluate((button) => {
    window.selectionTimes = null;
    button.addEventListener(
      "click",
      () => {
        const start = performance.now();
        let first;
        function frame() {
          const rows = document.querySelectorAll(".studioAssignRow");
          if (rows.length === 5) {
            first ??= performance.now();
            if (
              [...rows].every(
                (row) =>
                  !row.disabled &&
                  row
                    .querySelector(".studioAssignFit strong")
                    ?.textContent.includes("完成"),
              )
            ) {
              window.selectionTimes = {
                panelMs: Math.round(first - start),
                readyMs: Math.round(performance.now() - start),
              };
              return;
            }
          }
          requestAnimationFrame(frame);
        }
        requestAnimationFrame(frame);
      },
      { capture: true, once: true },
    );
  });
  await select.click();
  await page.waitForFunction(() => window.selectionTimes, null, {
    timeout: 45000,
  });
  const times = await page.evaluate(() => window.selectionTimes);
  assert.equal(
    await dialog.locator(".studioAssignSummary strong").innerText(),
    "60 项 · 60 人日",
  );
  assert.match(await dialog.locator(".studioAssign").innerText(), /2027-01-04/);
  assert.deepEqual(
    await dialog.locator(".studioAssignFit strong").allTextContents(),
    Array(5).fill("预计 3/26 完成"),
  );
  await page.keyboard.press("Escape");
  await dialog.locator(".studioAssign").waitFor({ state: "hidden" });
  return times;
}

for (const stride of [1, 2]) {
  await studio(
    (project) => {
      project.from = "2027-01-04";
      const tasks = Array.from({ length: 300 }, (_, i) => ({
        id: i ? "t" + i : "a",
        name: "任务" + i,
        owner: i % stride === 0 && i < 60 * stride ? "" : "p7",
        start: "",
        days: 1,
        rate: 1,
      }));
      project.rootTasks = [];
      project.features = [{ id: "f", name: "批量试排", color: 0, tasks }];
    },
    async (fixture) => {
      const runs = [];
      for (let i = 0; i < 3; i++) runs.push(await measure(fixture));
      assert.equal((await fixture.read()).revision, 2);
      const median = (key) => runs.map((r) => r[key]).sort((a, b) => a - b)[1];
      console.log({
        stride,
        runs,
        medianPanelMs: median("panelMs"),
        medianReadyMs: median("readyMs"),
      });
    },
  );
}
