import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
// At 401 distinct paths, remove a covered interior path, check the 400 remaining strokes and undo.
const mobile = process.env.WB_MOBILE === "1",
  n = Number(process.env.STUDIO_EDGE_SIDE || 20);

const before = Array.from({ length: n }, (_, i) => (i ? "a" + i : "a")),
  after = before.map((id) => id.replace("a", "b"));
const extra = process.env.STUDIO_EDGE_PLUS !== "0" && n === 20;
const total = n * n + Number(extra);
if (extra) after.push("extra");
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
          : {
              predecessors: (id === "extra" ? before.slice(0, 1) : before).map(
                (id) => ({ id, type: "FF", lag: 0 }),
              ),
            }),
      };
    });
  },
  async ({ page, btn, dialog, read }) => {
    page.setDefaultTimeout(12000);
    const click = (e) => (mobile ? e.tap() : e.click());
    await click(btn("全局"));
    for (const name of ["A", "B"]) await click(btn("折叠" + name + "批"));
    // Folding removes the vertical scrollbar. Read the pointer position only
    // after ResizeObserver has released its gutter and the SVG has resized.

    await page.waitForFunction(() => {
      const view = document.querySelector(".studioView");
      return view?.style.getPropertyValue("--studio-gutter") === "0px";
    });
    await click(dialog.getByRole("checkbox", { name: "休息日", exact: true }));
    const lines = dialog.locator("[data-studio-edge] .hit");
    const paths = await lines.count();
    assert.equal(paths, total);
    const target = await lines.evaluateAll((ps) => {
      const usable = ps.filter((p) =>
        JSON.parse(p.parentNode.dataset.studioEdge).every(
          (s) => s.length === 3,
        ),
      );
      const hidden = usable.filter((p) => !p.parentNode.querySelector(".wire"));
      const chosen = hidden.length ? hidden : usable;
      return [
        ps.indexOf(chosen[Math.floor(chosen.length / 2)]),
        hidden.length,
        ps.filter((p) => p.parentNode.querySelector(".wire")).length,
      ];
    });
    console.log({ total, eligibleHidden: target[1], painted: target[2] });
    assert.equal(target[1] > 0, total > 400);
    assert.ok(target[2] >= 2);
    assert.equal(target[2] === total, total <= 400);
    const chosen = lines.nth(target[0]);
    const [source, dest] = JSON.parse(
      await chosen.evaluate((el) => el.parentNode.dataset.studioEdge),
    );
    assert.ok(
      (await chosen.locator("title").textContent()).includes("任务" + source),
    );
    const [x, y, size] = await chosen.evaluate((p) => {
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
    assert.ok(size > 0 && size <= total);

    const state = () =>
      lines.evaluateAll((ps) =>
        ps.map((p) => [
          p.parentNode.dataset.studioEdge,
          p.parentNode.getAttribute("class"),
          p.getAttribute("d"),
          !!p.parentNode.querySelector(".wire"),
          p.textContent,
        ]),
      );
    const prior = await state();
    const check = async () => {
      await page.waitForFunction(() => {
        const svg = document.querySelector("svg.studioPaths");
        return (
          svg &&
          getComputedStyle(svg).display !== "none" &&
          getComputedStyle(svg).visibility !== "hidden" &&
          svg.getBoundingClientRect().width > 0
        );
      });
      assert.deepEqual(await state(), prior);
    };
    const search = dialog.getByLabel("搜索依赖", { exact: true });
    for (const method of ["toolbar", "tap"]) {
      if (method === "toolbar") await click(btn("依赖 " + total));
      else if (mobile) await page.touchscreen.tap(x, y);
      else await page.mouse.click(x, y);
      await search.waitFor();
      const svg = dialog.locator("svg.studioPaths");
      const isHidden = () =>
        svg.evaluate((el) => getComputedStyle(el).display === "none");
      console.log({ total, method, hidden: await isHidden() });
      assert.equal(await isHidden(), total > 400);
      await search.fill(source + " " + dest);
      const pairs = dialog.locator(".studioPair");
      assert.equal(await pairs.count(), 1);
      const title = await pairs.first().innerText();
      assert.ok(
        title.includes("任务" + source) && title.includes("任务" + dest),
      );
      if (method === "toolbar") {
        await search.press("Escape");
        await search.press("Escape");
        await search.waitFor({ state: "hidden" });
        await check();
      } else {
        await click(btn("解除依赖", pairs.first()));
        await btn("依赖 " + (total - 1)).waitFor();
        assert.equal(await lines.count(), total - 1);
        if (total === 401)
          assert.equal(
            await dialog.locator("[data-studio-edge] .wire").count(),
            400,
          );
        await click(btn("依赖 " + (total - 1)));
        await search.waitFor();
        assert.equal(await isHidden(), total - 1 > 400);
        await page.keyboard.press("Escape");
        await search.waitFor({ state: "hidden" });
        await click(btn("撤销"));
        await btn("依赖 " + total).waitFor();
        await check();
      }
    }
    assert.equal((await read()).revision, 2);
  },
  "2027-02-03",
);
