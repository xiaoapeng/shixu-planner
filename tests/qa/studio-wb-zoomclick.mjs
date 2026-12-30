import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
import { zoomProject } from "./studio-zoom-fixture.mjs";
const results = [];
for (const keyboard of [false, true])
  await studio(zoomProject, async ({ dialog, row, btn, page, read }) => {
    const activate = async (x) =>
      keyboard
        ? x.press("Enter")
        : process.env.WB_MOBILE === "1"
          ? x.tap()
          : x.click();
    const panel = dialog.locator(".studioScaleDetail");
    const anchor = dialog.getByLabel("批次起点");
    await row("a").locator(".studioName").click();
    const before = await anchor.inputValue();
    await activate(dialog.locator('[data-studio-day="2027-01-06"]'));
    const after = await anchor.inputValue();
    const states = [];
    for (const selector of [".studioPhases", ".studioMarks"]) {
      await activate(dialog.locator(selector + " .studioScaleLabel").first());
      states.push(await panel.isVisible());
      if (await panel.isVisible()) await page.keyboard.press("Escape");
      await dialog.waitFor();
    }
    await btn("全局").click();
    const tick = dialog.locator("[data-studio-zoom]").first();
    const d = await tick.getAttribute("data-studio-zoom");
    await activate(tick);
    const zoom = await dialog.locator('[data-studio-day="' + d + '"]').count();
    console.log({ keyboard, before, after, states, zoom });
    results.push([after, ...states, zoom]);
    assert.equal((await read()).revision, 2);
  });
assert.deepEqual(results, Array(2).fill(["2027-01-06", true, true, 1]));
