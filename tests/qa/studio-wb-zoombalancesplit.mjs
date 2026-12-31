import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const results = [];
for (const mode of ["rotate", "space", "direct", "refocus"])
  await studio(
    (p, data) => {
      p.from = "2027-01-04";
      p.to = "2027-02-26";
      p.rootTasks[0].owner = "p0";
      data.projects.push({
        ...p,
        id: "q",
        name: "其他",
        rootTasks: [
          {
            ...p.rootTasks[0],
            id: "ext",
            start: "2027-01-29",
            days: 0.73,
            rate: 0.73,
          },
        ],
      });
      p.studio = { order: [..."abcd"], batches: [["a"]], fixed: [] };
    },
    async ({ page, dialog, row, btn, read }) => {
      const resize = async (w, h) => {
        await page.setViewportSize({ width: w, height: h });
        await page.evaluate(
          () =>
            new Promise((r) =>
              requestAnimationFrame(() =>
                requestAnimationFrame(() => requestAnimationFrame(r)),
              ),
            ),
        );
      };
      await resize(Number(process.env.STUDIO_BAL_WIDTH || 390), 844);
      const input = dialog.getByLabel("批次起点");
      await row("a").locator(".studioName").click();
      await input.fill("");
      await btn("全局").click();
      const low = dialog.locator('[data-studio-balance="2027-01-29"]');
      const active = () =>
        page.evaluate(
          () =>
            document.activeElement.ariaLabel || document.activeElement.tagName,
        );
      await low.focus();
      const before = await active();
      if (mode === "space") await page.keyboard.down("Space");
      if (mode !== "direct") await resize(844, 390);
      const target = await low.getAttribute("aria-label");
      if (mode === "refocus") await low.focus();
      const focused = await active();
      if (mode === "space") await page.keyboard.up("Space");
      else await page.keyboard.press("Enter");
      const after = await active();
      const value = await input.inputValue();
      console.log(
        JSON.stringify({ mode, before, target, focused, after, value }),
      );
      assert.equal((await read()).revision, 2);
      results.push(after);
    },
  );
assert.deepEqual(results, Array(4).fill("2027-01-29"));
