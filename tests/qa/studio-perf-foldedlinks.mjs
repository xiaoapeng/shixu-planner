import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
// STUDIO_EDGE_SIDE=12, 24, 48 or 64. Compare the same pairs via SVG and toolbar.
const mobile = process.env.WB_MOBILE === "1",
  n = Number(process.env.STUDIO_EDGE_SIDE || 48);

// Compare the product default, its opposite and the restored default. Inline
// display alone no longer tells us whether the browser paints this layer.
async function background(dialog) {
  const svg = dialog.locator("svg.studioPaths");
  const prior = await svg.evaluate((el) => el.style.display);
  const initial = await svg.isVisible();
  return async (control) => {
    await svg.evaluate(
      (el, value) => (el.style.display = value),
      control ? (initial ? "none" : "block") : prior,
    );
    const visible = await svg.isVisible();
    assert.equal(visible, control ? !initial : initial);
    return !visible;
  };
}

const before = Array.from({ length: n }, (_, i) => (i ? "a" + i : "a")),
  after = before.map((id) => id.replace("a", "b"));
await studio(
  (p, data) => {
    data.calendar["2027-02-01"] = false;
    p.from = "2027-01-04";
    p.to = "2027-02-26";
    p.studio = {
      order: [...before, ...after],
      batches: [before, after],
      fixed: [],
    };
    p.rootTasks = p.studio.order.map((id) => {
      const pred = before.includes(id);
      return {
        id,
        name: "任务" + id,
        owner: pred ? "p2" : "p0",
        days: 0.01,
        rate: 0.01,
        start: "2027-01-29",
        actual: pred ? "2027-01-31" : "2027-02-01",
        ...(pred
          ? {}
          : { predecessors: before.map((id) => ({ id, type: "FF", lag: 0 })) }),
      };
    });
  },
  async ({ page, btn, dialog, read }) => {
    page.setDefaultTimeout(6000);
    const click = (e) => (mobile ? e.tap() : e.click());
    await click(btn("全局"));
    for (const name of ["A", "B"]) await click(btn("折叠" + name + "批"));
    // Folding removes the vertical scrollbar. Read the pointer position only
    // after ResizeObserver has released its gutter and the SVG has resized.
    if (!process.env.STUDIO_EDGE_IMMEDIATE)
      await page.waitForFunction(() => {
        const view = document.querySelector(".studioView");
        return view?.style.getPropertyValue("--studio-gutter") === "0px";
      });
    const visible = process.env.STUDIO_EDGE_VISIBLE === "1";
    if (visible)
      await click(
        dialog.getByRole("checkbox", { name: "休息日", exact: true }),
      );
    const lines = dialog.locator("[data-studio-edge] .hit");
    // STUDIO_EDGE_UNGROUPED compares the paged build before SVG sharing.
    const legacy = process.env.STUDIO_EDGE_LEGACY === "1";
    const shared =
      n * n > 40 &&
      !visible &&
      !legacy &&
      process.env.STUDIO_EDGE_UNGROUPED !== "1";
    const paths = await lines.count();
    const painted = await dialog.locator("[data-studio-edge] .wire").count();
    assert.equal(paths, shared ? 1 : n * n);
    const [x, y, size] = await lines.first().evaluate((p) => {
      const pt = p
        .getPointAtLength(p.getTotalLength() / 2)
        .matrixTransform(p.getScreenCTM());
      return [
        pt.x,
        pt.y,
        document
          .elementsFromPoint(pt.x, pt.y)
          .filter((el) => el.matches("[data-studio-edge] .hit"))
          .reduce(
            (sum, el) => sum + Number(el.parentNode.dataset.studioCount ?? 1),
            0,
          ),
      ];
    });
    if (visible) assert.ok(size > 0 && size <= n * n);
    else assert.equal(size, n * n);
    const toolbar = visible || process.env.STUDIO_EDGE_TOOLBAR === "1";
    await page.evaluate(() => {
      const start = () => {
        window.start = performance.now();
        window.measurements = [];
        if (PerformanceObserver.supportedEntryTypes.includes("longtask"))
          new PerformanceObserver((entries) =>
            window.measurements.push(
              ...entries
                .getEntries()
                .filter((e) => e.startTime >= window.start - 2)
                .map((e) => Math.round(e.duration)),
            ),
          ).observe({ type: "longtask" });
        const changes = new MutationObserver(() => {
          if (!document.querySelector(".studioPair")) return;
          changes.disconnect();
          window.mounted = performance.now();
          requestAnimationFrame(() =>
            requestAnimationFrame(() => {
              window.ready = performance.now();
            }),
          );
        });
        changes.observe(document.body, { subtree: true, childList: true });
      };
      document.addEventListener("pointerdown", start, {
        once: true,
        capture: true,
      });
    });
    if (toolbar) await click(btn("依赖 " + n * n));
    else if (mobile) await page.touchscreen.tap(x, y);
    else await page.mouse.click(x, y);
    await page.waitForFunction(() => !!window.ready);
    const report = await page.evaluate(() => {
      const rows = document.querySelectorAll(".studioPair");
      return {
        rows: rows.length,
        elements: document.querySelectorAll(".studioPair,.studioPair *").length,
        mountMs: Math.round(window.mounted - window.start),
        twoFramesMs: Math.round(window.ready - window.start),
        longTasks: window.measurements,
      };
    });
    console.log(
      JSON.stringify({ n, mobile, toolbar, paths, painted, ...report }),
    );
    // Run the same measurement on the unpaged baseline with STUDIO_EDGE_LEGACY=1.
    assert.equal(report.rows, legacy ? n * n : Math.min(40, n * n));
    if (!legacy && n * n > 40) {
      const pager = dialog.getByLabel("依赖页码", { exact: true });
      assert.equal(
        await pager.locator("option").count(),
        Math.ceil((n * n) / 40),
      );
    }
    // Measure real key events separately from replacing the entire field.
    if (!legacy && n * n > 40 && process.env.STUDIO_EDGE_KEYS === "1") {
      const input = dialog.getByLabel("搜索依赖", { exact: true });
      const compare = await background(dialog);
      const query = "a" + (n - 1) + " b" + (n - 1);
      await input.focus();
      await page.evaluate(() => {
        let start = 0;
        document.addEventListener(
          "keydown",
          () => {
            if (window.keyEvents?.length === 0) start = performance.now();
          },
          true,
        );
        document.addEventListener(
          "input",
          () => {
            const events = window.keyEvents;
            if (!events) return;
            const t = performance.now();
            const event = { at: Math.round(t - start) };
            events.push(event);
            requestAnimationFrame(() =>
              requestAnimationFrame(
                () => (event.frames = Math.round(performance.now() - t)),
              ),
            );
          },
          true,
        );
      });
      for (const control of [false, true, false]) {
        const hidden = await compare(control);
        await input.fill("");
        await page.evaluate(
          () =>
            new Promise((r) =>
              requestAnimationFrame(() => requestAnimationFrame(r)),
            ),
        );
        await page.evaluate(() => (window.keyEvents = []));
        await page.keyboard.type(query);
        await page.waitForFunction(
          (n) =>
            window.keyEvents.length === n &&
            window.keyEvents.every((e) => Number.isFinite(e.frames)),
          query.length,
        );
        const events = await page.evaluate(() => window.keyEvents);
        const last = events.at(-1);
        console.log(
          JSON.stringify({
            control,
            hidden,
            elapsed: last.at,
            ready: last.at + last.frames,
            events,
          }),
        );
        const match = dialog.locator(".studioPair b");
        assert.equal(await match.count(), 1);
        assert.ok((await match.innerText()).includes("任务a" + (n - 1)));
        assert.ok((await match.innerText()).includes("任务b" + (n - 1)));
      }
      await input.press("Escape");
      await page.evaluate(() => {
        document.addEventListener(
          "keydown",
          () => {
            const start = performance.now();
            requestAnimationFrame(() =>
              requestAnimationFrame(() => {
                window.closeMs = Math.round(performance.now() - start);
              }),
            );
          },
          { capture: true, once: true },
        );
      });
      await input.press("Escape");
      await input.waitFor({ state: "hidden" });
      await page.waitForFunction(() => Number.isFinite(window.closeMs));
      assert.ok(await dialog.locator("svg.studioPaths").isVisible());
      console.log("closeMs", await page.evaluate(() => window.closeMs));
    }
    // Compare the same seven inputs, switching the background in the middle.
    if (
      !legacy &&
      n * n > 40 &&
      process.env.STUDIO_EDGE_KEYS !== "1" &&
      process.env.STUDIO_EDGE_SEARCH === "1"
    ) {
      const input = dialog.getByLabel("搜索依赖", { exact: true }),
        status = dialog.locator(".studioRelationPager [role=status]"),
        pages = dialog.getByLabel("依赖页码", { exact: true });
      const active = () => dialog.locator(".studioPair b").allInnerTexts();
      const all = await active();
      const q = "任务A" + (n - 1) + " 任务B" + (n - 1);
      await page.evaluate(() => {
        window.queryTimes = [];
        document.addEventListener(
          "input",
          () => {
            const start = performance.now();
            requestAnimationFrame(() =>
              requestAnimationFrame(() =>
                window.queryTimes.push(Math.round(performance.now() - start)),
              ),
            );
          },
          true,
        );
      });
      let count = 0;
      const compare = await background(dialog);
      for (const control of [false, true, true, false]) {
        const hide = await compare(control);
        await page.evaluate(
          () =>
            new Promise((r) =>
              requestAnimationFrame(() => requestAnimationFrame(r)),
            ),
        );
        const base = count;
        for (const [text, size] of [
          ["任务B", n * n],
          ["任务B" + (n - 1), n],
          [q, 1],
          ["无结果", 0],
          ["任​务A" + (n - 1), n],
          ["", n * n],
          [q, 1],
        ]) {
          await input.fill(text);
          await page.waitForFunction(
            (a) => window.queryTimes.length === a,
            ++count,
          );
          assert.equal((await active()).length, Math.min(40, size));
          assert.equal(
            await pages.locator("option").count(),
            Math.max(1, Math.ceil(size / 40)),
          );
          assert.equal(await pages.inputValue(), "1");
          assert.ok((await status.innerText()).includes(size + " 条"));
          if (!text) assert.deepEqual(await active(), all);
        }
        console.log(
          "queries",
          hide,
          JSON.stringify(
            await page.evaluate(
              (start) => window.queryTimes.slice(start),
              base,
            ),
          ),
        );
      }
      await input.press("Escape");
      assert.deepEqual(await active(), all);
      await input.press("Escape");
      await input.waitFor({ state: "hidden" });
    }
    assert.equal((await read()).revision, 2);
  },
  "2027-02-03",
);
