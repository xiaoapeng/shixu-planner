import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
process.env.WB_MOBILE = "1";
const failures = [];
for (const phase of [false, true])
  await studio(
    (p) => {
      p[phase ? "phases" : "marks"] = [
        p.from,
        "2027-01-19",
        "2027-02-09",
        "2027-03-02",
      ].map((date, i) => ({
        id: "s" + i,
        name: "交接节点" + i,
        date,
        color: i % 3,
      }));
    },
    async ({ page, dialog, read, btn }) => {
      const resize = async (width, height) => {
        await page.setViewportSize({ width, height });
        await page.evaluate(
          () =>
            new Promise((r) =>
              requestAnimationFrame(() =>
                requestAnimationFrame(() => requestAnimationFrame(r)),
              ),
            ),
        );
      };
      const initial = await read();
      await btn("全局").tap();
      await resize(932, 430);
      const labels = dialog.locator(
        (phase ? ".studioPhases" : ".studioMarks") + " .studioScaleLabel",
      );
      const chosen = labels.filter({ hasText: "交接节点1" });
      console.log(await labels.allTextContents());
      assert.equal(await chosen.count(), 1);
      await chosen.tap();
      const panel = dialog.locator(".studioScaleDetail");
      assert.match(await panel.innerText(), /交接节点1/);
      await resize(390, 844);
      const state = await dialog.evaluate((root) => ({
        details: root.querySelector(".studioScaleDetail")?.innerText,
        focused: document.activeElement.tagName,
        label: document.activeElement.ariaLabel,
      }));
      console.log({ phase, state, labels: await labels.allTextContents() });
      await page.keyboard.press("Escape");
      console.log({ studioOpen: await dialog.isVisible() });
      if (
        !state.details?.includes("交接节点1") &&
        !state.label?.includes("交接节点1")
      )
        failures.push(phase);
      assert.equal((await read()).revision, initial.revision);
    },
  );
assert.deepEqual(failures, []);
