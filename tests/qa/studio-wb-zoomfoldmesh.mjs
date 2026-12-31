import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const mobile = process.env.WB_MOBILE === "1",
  n = Number(process.env.STUDIO_EDGE_SIDE || 6);
const same = process.env.STUDIO_EDGE_REMOTE === "same";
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
        days: 0.05,
        rate: 0.05,
        start: "2027-01-29",
        actual: pred ? "2027-01-31" : "2027-02-01",
        ...(pred
          ? {}
          : { predecessors: before.map((id) => ({ id, type: "FF", lag: 0 })) }),
      };
    });
  },
  async ({ page, btn, dialog, read, save, rebase, openStudio }) => {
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
    const lines = dialog.locator("[data-studio-edge] .hit");
    assert.equal(await lines.count(), n * n > 40 ? 1 : n * n);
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
    console.log({ x, y, size });
    assert.equal(size, n * n, "命中的连线必须保留全部依赖");
    if (mobile) await page.touchscreen.tap(x, y);
    else await page.mouse.click(x, y);
    const pairs = dialog.locator(".studioPair");
    await pairs.first().waitFor();
    console.log(await pairs.count());
    const total = n * n;
    assert.equal(await pairs.count(), Math.min(total, 40));
    if (total > 40) {
      const pager = dialog.getByLabel("依赖页码", { exact: true });
      const pages = Math.ceil(total / 40);
      assert.equal(await pager.locator("option").count(), pages);
      await pager.selectOption(String(pages));
      assert.equal(await pairs.count(), total - (pages - 1) * 40);
      assert.ok(await btn("下一页依赖").isDisabled());
    }
    const last = pairs.last();
    const title = await last.locator("b").innerText();
    console.log(title);
    const [source, target] = [...title.matchAll(/任务([ab]\d*)/g)].map(
      (v) => v[1],
    );
    assert.equal(source, before.at(-1));
    assert.equal(target, after.at(-1));
    await click(last.getByRole("button", { name: "解除依赖" }));
    await btn("依赖 " + (n * n - 1)).waitFor();
    await click(btn("撤销"));
    await btn("依赖 " + n * n).waitFor();
    await click(btn("重做"));
    const { data } = await read();
    const update = data.projects[0].rootTasks.find(
      (t) => t.id === (same ? target : after[0]),
    );
    update.predecessors.find((e) => e.id === (same ? source : before[0])).lag =
      2;
    data.calendar["2027-02-01"] = true;
    await save(data);
    await rebase();
    if (same) {
      assert.match(await dialog.innerText(), /第 1 步未完成/);
      const latest = await read();
      assert.equal(latest.revision, 3);
      assert.deepEqual(latest.data, data);
      return;
    }
    await click(btn("预览更改"));
    await click(btn("确认保存"));
    await dialog.waitFor({ state: "hidden" });
    const old = data.projects[0].rootTasks.find((t) => t.id === target);
    old.predecessors = old.predecessors.filter((e) => e.id !== source);
    const latest = await read();
    assert.equal(latest.revision, 4);
    assert.deepEqual(latest.data, data);
    await page.reload();
    await openStudio();
    await click(btn("全局"));
    assert.equal(await lines.count(), n * n - 1);
  },
  "2027-02-03",
);
