import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const reopen = !!process.env.STUDIO_LABEL_REOPEN;
const rotate = reopen || !!process.env.STUDIO_LABEL_SHRINK;
const failures = [];
for (const phase of [false, true])
  await studio(
    (p) => {
      p.from = "2027-01-01";
      p.to = "2027-01-31";
      p[phase ? "phases" : "marks"] = (
        rotate ? ["14", "18", "27"] : ["04", "06", "27"]
      ).map((d, i) => ({
        id: "m" + i,
        name: "节点" + i,
        date: "2027-01-" + d,
        color: i,
      }));
    },
    async ({ page, dialog, read }) => {
      if (rotate) await page.setViewportSize({ width: 844, height: 390 });
      else if (process.env.WB_MOBILE !== "1")
        await page.setViewportSize({ width: 800, height: 760 });
      const label = dialog
        .locator(
          (phase ? ".studioPhases" : ".studioMarks") + " .studioScaleLabel",
        )
        .first();
      const view = dialog.locator(".studioView");

      const mobile = process.env.WB_MOBILE === "1";
      if (mobile) await label.tap();
      else await label.click();
      await dialog.locator(".studioScaleDetail").waitFor({ timeout: 2000 });
      if (process.env.STUDIO_LABEL_WHEEL) {
        const point = await dialog
          .locator('[data-studio-day="2027-01-13"]')
          .boundingBox();
        await page.mouse.move(
          point.x + point.width / 2,
          point.y + point.height / 2,
        );
        await page.mouse.wheel(510, 0);
        await page.waitForFunction(
          () => !document.querySelector('[data-studio-day="2027-01-04"]'),
          undefined,
          { timeout: 3500 },
        );
        const state = await dialog.evaluate((root) => ({
          inside: root.contains(document.activeElement),
          focus:
            document.activeElement.className || document.activeElement.tagName,
          detail: !!root.querySelector(".studioScaleDetail"),
        }));
        console.log({ phase, state });
        if (!state.inside) failures.push(phase);
        assert.equal((await read()).revision, 2);
        return;
      }
      if (reopen) {
        await page.keyboard.press("Escape");
        await dialog.locator(".studioScaleDetail").waitFor({ state: "hidden" });
        assert.ok(await label.evaluate((b) => document.activeElement === b));
      }
      if (rotate) await page.setViewportSize({ width: 390, height: 844 });
      else await view.evaluate((root) => root.scrollTo({ left: 240 }));
      await page.evaluate(
        () =>
          new Promise((r) =>
            requestAnimationFrame(() =>
              requestAnimationFrame(() => requestAnimationFrame(r)),
            ),
          ),
      );
      if (reopen) {
        await page.keyboard.press("Enter");
        await dialog.locator(".studioScaleDetail").waitFor({ timeout: 2000 });
      }
      const state = await view.evaluate((root) => {
        const label = document.activeElement.getBoundingClientRect(),
          tip = document.querySelector(".studioScaleDetail"),
          frozen = root
            .querySelector(".studioHead .studioLabelHead")
            .getBoundingClientRect();
        return {
          left: root.scrollLeft,
          edge: frozen.right,
          right: label.right,
          start: label.left,
          title: document.activeElement.ariaLabel,
          panel: tip?.getBoundingClientRect().x,
          blocked: [...root.querySelectorAll("button")]
            .filter((b) => {
              const r = b.getBoundingClientRect();
              return (
                tip &&
                r.width &&
                document.elementFromPoint(
                  r.x + r.width / 2,
                  r.y + r.height / 2,
                ) === tip
              );
            })
            .map((b) => b.ariaLabel || b.title || b.innerText),
        };
      });
      console.log({ phase, state });
      if (rotate) {
        if (state.start >= 390 && state.panel !== undefined)
          failures.push(phase);
      } else {
        assert.ok(state.left >= 150);
        assert.ok(
          (await label.boundingBox()).x + (await label.boundingBox()).width <
            state.edge,
        );
        if (state.panel !== undefined) failures.push(phase);
      }
      assert.equal((await read()).revision, 2);
    },
  );
assert.deepEqual(failures, []);
