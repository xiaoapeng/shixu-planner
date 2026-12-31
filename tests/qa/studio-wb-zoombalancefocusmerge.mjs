import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const lost = [];
for (const kind of ["merge", "daily"])
  await studio(
    (p, data) => {
      p.from = "2027-01-04";
      p.to = kind === "merge" ? "2027-02-26" : "2027-01-19";
      p.rootTasks[0].owner = "p0";
      data.projects.push({
        ...p,
        id: "q",
        name: "其他",
        rootTasks: [
          {
            ...p.rootTasks[0],
            id: "ext",
            start: "2027-01-06",
            days: 0.73,
            rate: 0.73,
          },
          ...(kind === "merge"
            ? [
                {
                  ...p.rootTasks[0],
                  id: "extra",
                  start: "2027-01-29",
                  days: 0.95,
                  rate: 0.95,
                },
              ]
            : []),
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
      const small = () => resize(320, 844),
        wide = () => resize(844, 390);
      const input = dialog.getByLabel("批次起点");
      await row("a").locator(".studioName").click();
      await input.fill("");
      await btn("全局").click();
      const active = () =>
        page.evaluate(
          () =>
            document.activeElement.ariaLabel ||
            document.activeElement.textContent?.slice(0, 8),
        );
      for (const focus of ["balance", "zoom"]) {
        await (kind === "merge" ? wide() : small());
        const target =
          focus === "balance"
            ? "2027-01-06"
            : kind === "merge"
              ? "2027-01-25"
              : "2027-01-04";
        const el = dialog.locator(
          "[data-studio-" + focus + '="' + target + '"]',
        );
        await el.focus();
        const before = await active();
        await (kind === "merge" ? small() : wide());
        const state = await dialog.evaluate((root) => ({
          focused: document.activeElement.tagName,
          label: document.activeElement.ariaLabel,
          inside: root.contains(document.activeElement),
        }));
        await page.keyboard.press("Tab");
        const after = await active();
        console.log(JSON.stringify({ kind, focus, before, state, after }));
        if (!state.inside) lost.push([kind, focus]);
        assert.equal(await input.inputValue(), "");
        assert.equal((await read()).revision, 2);
      }
    },
  );
assert.deepEqual(lost, []);
