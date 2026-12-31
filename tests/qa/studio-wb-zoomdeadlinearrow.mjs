import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const results = [];
const same = !!process.env.STUDIO_EDGE_SAME;
const both = same || !!process.env.STUDIO_EDGE_BOTH;
const label = same || !!process.env.STUDIO_EDGE_LABEL;
for (const grouped of [false, true])
  await studio(
    (p) => {
      p.from = "2027-01-01";
      p.to = "2027-01-31";
      p.phases = ["01", "11", "18", "25"].map((day, i) => ({
        id: "s" + i,
        date: "2027-01-" + day,
        name: "阶段" + i,
        color: i,
      }));
      Object.assign(p.rootTasks[0], { owner: "p0", start: "2027-01-07" });
      p.rootTasks.slice(1).forEach((t, i) =>
        Object.assign(t, {
          owner: "p2",
          start: "2027-01-" + ["08", "11", "12"][i],
          ...(grouped || !i
            ? { phaseDeadline: { id: "s" + i, advance: 0 } }
            : {}),
          ...(!i ? { predecessors: [{ id: "a", lag: 0 }] } : {}),
        }),
      );
      p.studio = { order: [..."abcd"], batches: [["b", "c", "d"]], fixed: [] };
      if (both) {
        p.rootTasks.push({
          ...p.rootTasks[0],
          id: "e",
          name: "任务e",
          start: "2027-01-13",
          predecessors: [{ id: "c", lag: 0 }],
        });
        p.studio.order.push("e");
        if (same) {
          p.rootTasks[1].start = "2027-01-11";
          p.rootTasks[4].predecessors = [{ id: "c", lag: 0, type: "SS" }];
        }
      }
    },
    async ({ page, dialog, btn, read }) => {
      await page.setViewportSize({
        width: Number(process.env.STUDIO_EDGE_WIDTH || 390),
        height: 844,
      });
      await btn("折叠A批").click();
      await btn("全局").click();
      await page.evaluate(
        () =>
          new Promise((r) =>
            requestAnimationFrame(() => requestAnimationFrame(r)),
          ),
      );
      if (grouped && process.env.STUDIO_EDGE_MATRIX) {
        const failed = [];
        const widths = [
          ...Array.from({ length: 61 }, (_, i) => 320 + 5 * i),
          667,
          768,
          844,
          900,
          920,
          921,
          1024,
          1280,
          1366,
        ];
        for (const width of widths) {
          await page.setViewportSize({ width, height: 844 });
          const missed = await dialog.evaluate(async (root) => {
            for (let i = 0; i < 3; i++)
              await new Promise((r) => requestAnimationFrame(r));
            const errors = [];
            for (const el of root.querySelectorAll(".studioDeadline button")) {
              const r = el.getBoundingClientRect();
              const target = document.elementFromPoint(
                r.x + r.width / 2,
                r.y + r.height / 2,
              );
              if (!el.contains(target))
                errors.push([
                  el.ariaLabel,
                  target?.closest("[data-studio-edge]")?.dataset.studioEdge,
                ]);
            }
            for (const el of root.querySelectorAll(
              "[data-studio-edge] path[transform]",
            )) {
              const p = new DOMPoint(0, -4).matrixTransform(el.getScreenCTM());
              if (
                document
                  .elementFromPoint(p.x, p.y)
                  ?.closest("[data-studio-edge]") !==
                el.closest("[data-studio-edge]")
              )
                errors.push(["arrow", p.x, p.y]);
            }
            return errors;
          });
          if (missed.length) failed.push([width, missed]);
        }
        console.log("widths", widths.length, JSON.stringify(failed));
        assert.deepEqual(failed, []);
        await page.setViewportSize({
          width: Number(process.env.STUDIO_EDGE_WIDTH || 390),
          height: 844,
        });
        await page.evaluate(
          () =>
            new Promise((r) =>
              requestAnimationFrame(() => requestAnimationFrame(r)),
            ),
        );
      }
      const hit = await dialog
        .locator("[data-studio-edge] path[transform]")
        .evaluateAll((arrows) =>
          arrows.map((el) => {
            const p = new DOMPoint(0, -4).matrixTransform(el.getScreenCTM());
            const surface = document.elementFromPoint(p.x, p.y);
            const labels = [
              ...document.querySelectorAll(".studioDeadline button"),
            ].map((el) => [el.ariaLabel, el.getBoundingClientRect().toJSON()]);
            return {
              x: p.x,
              y: p.y,
              edge: !!surface.closest("[data-studio-edge]"),
              label: surface.ariaLabel,
              labels: labels.map(([n, r]) => [n, r.x, r.right, r.y, r.bottom]),
            };
          }),
        )
        .then((hits) => {
          console.log(JSON.stringify(hits));
          assert.equal(hits.length, both ? 2 : 1);
          return hits.find((h) => !h.edge) ?? hits[0];
        });
      if (grouped && label) {
        const rect = await dialog
          .locator(".studioDeadline button")
          .first()
          .boundingBox();
        hit.x = rect.x + rect.width / 2;
        hit.y = rect.y + rect.height / 2;
      }
      if (process.env.WB_MOBILE === "1")
        await page.touchscreen.tap(hit.x, hit.y);
      else await page.mouse.click(hit.x, hit.y);
      await page.evaluate(
        () =>
          new Promise((r) =>
            requestAnimationFrame(() => requestAnimationFrame(r)),
          ),
      );
      const panel = await dialog.locator(".studioPair").allTextContents(),
        detail = await dialog.locator(".studioScaleDetail").allTextContents();
      console.log(JSON.stringify({ grouped, hit, panel, detail }));
      assert.equal((await read()).revision, 2);
      results.push(grouped && label ? detail.length : panel.length);
    },
  );
assert.deepEqual(results, [1, 1]);
