import { studio } from "./studio-wb-fixture.mjs";
import assert from "node:assert/strict";
await studio(
  (p) => {
    Object.assign(p.rootTasks[1], {
      owner: "p2",
      start: "2027-01-04",
      days: 0.1,
      rate: 0.1,
    });
    p.studio = {
      order: ["a", "b", "c", "d"],
      batches: [],
      fixed: [{ id: "b", from: "2027-01-04", to: "2027-01-04", rate: 0.1 }],
    };
  },
  async ({ page, dialog, row }) => {
    const pick = (id) => row(id).locator(".studioPick");
    const chosen = () =>
      dialog
        .locator('.studioPick[aria-pressed="true"]')
        .evaluateAll((els) =>
          els.map((el) => el.closest("[data-studio-task]").dataset.studioTask),
        );
    await pick("a").click();
    await pick("c").click({ modifiers: ["Shift"] });
    const mouse = await chosen();
    console.log("鼠标", mouse);
    assert.deepEqual(mouse, ["a", "c"]);
    await page.keyboard.press("Escape");
    await pick("a").focus();
    await page.keyboard.press("Shift+ArrowDown");
    await page.keyboard.press("Shift+ArrowDown");
    const keys = await chosen();
    console.log(
      "键盘",
      keys,
      await page.evaluate(() => document.activeElement?.className),
    );
    assert.ok(keys.includes("c") && !keys.includes("b"));
  },
);
