import { studio } from "./studio-wb-fixture.mjs";
import assert from "node:assert/strict";
for (const early of [false, true])
  await studio(
    (p) => {
      Object.assign(p.rootTasks[1], { owner: "p2", start: "2027-01-08" });
    },
    async ({ page, btn, row, order, read }) => {
      await btn("退出沉浸排期").click();
      await page
        .locator('.sheet [data-rel-row="b"] .childName')
        .press("Shift+F10");
      const opt = page.getByRole("menuitem", {
        name: "在排期助手中打开",
        exact: true,
      });
      await opt.waitFor();
      // Focus the new control at mount, as in studio-desktop-zoom.
      if (early)
        await page.evaluate(() => {
          window.moves = [];
          document.addEventListener(
            "focusin",
            (e) =>
              window.moves.push([
                e.target.closest("[data-studio-task]")?.dataset.studioTask,
                e.target.className,
              ]),
            true,
          );
          const observer = new MutationObserver(() => {
            const rank = document.querySelector(
              'dialog[open] [data-studio-task="c"] .studioRank',
            );
            if (rank) {
              observer.disconnect();
              rank.focus();
            }
          });
          observer.observe(document.body, { childList: true, subtree: true });
        });
      await opt.click();
      await row("c").waitFor();
      await page.evaluate(
        () =>
          new Promise((r) =>
            requestAnimationFrame(() => requestAnimationFrame(r)),
          ),
      );
      if (!early) await row("c").locator(".studioRank").focus();
      const active = await page.evaluate(() => [
        document.activeElement.closest("[data-studio-task]")?.dataset
          .studioTask,
        document.activeElement.className,
        window.moves,
      ]);
      await page.keyboard.press("ArrowDown");
      const actual = await order();
      console.log(JSON.stringify({ early, active, actual }));
      assert.equal((await read()).revision, 2);
      assert.deepEqual(active.slice(0, 2), ["c", "studioRank"]);
      assert.deepEqual(actual, [..."abdc"]);
    },
  );
