import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const mobile = process.env.WB_MOBILE === "1",
  n = 2;

const aria = process.env.STUDIO_WIRE_ARIA === "1";
const separator = aria ? "，后续任务 " : " → ";
const before = Array.from({ length: n }, (_, i) => (i ? "a" + i : "a")),
  after = before.map((id) => id.replace("a", "b"));
await studio(
  (p, data) => {
    data.calendar["2027-02-01"] = false;
    p.name = "项目";
    const names = {
      a: "前",
      a1: "前" + separator + "项目 / 中",
      b: "中" + separator + "项目 / 后",
      b1: "后",
    };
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
        name: names[id] ?? "任务" + id,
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
  async ({ page, btn, dialog, read }) => {
    const original = await read();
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
    assert.equal(await lines.count(), n * n);
    const [x, y, size] = await lines.first().evaluate((p) => {
      const pt = p
        .getPointAtLength(p.getTotalLength() / 2)
        .matrixTransform(p.getScreenCTM());
      return [
        pt.x,
        pt.y,
        document
          .elementsFromPoint(pt.x, pt.y)
          .filter((el) => el.matches("[data-studio-edge] .hit")).length,
      ];
    });
    console.log({ x, y, size });
    if (mobile) await page.touchscreen.tap(x, y);
    else await page.mouse.click(x, y);
    const pairs = dialog.locator(".studioPair");
    await pairs.first().waitFor();
    console.log(await pairs.count());
    assert.equal(await pairs.count(), n * n);
    const names = await pairs.allInnerTexts();
    if (aria) {
      const labels = await pairs
        .locator("button")
        .evaluateAll((buttons) =>
          buttons.map((b) =>
            [
              b.getAttribute("aria-label") || b.innerText,
              b.getAttribute("aria-description"),
            ].join(" "),
          ),
        );
      console.log(labels);
      assert.equal(
        new Set(labels).size,
        n * n,
        "解除按钮的名称和描述应区分各条依赖",
      );
    }
    console.log(names);
    assert.deepEqual(await read(), original);
    assert.equal(
      new Set(names).size,
      n * n,
      "重叠线详情必须能区分不同前置和后续任务",
    );
    if (process.env.STUDIO_WIRE_INDEX !== undefined) {
      const k = Number(process.env.STUDIO_WIRE_INDEX || 0);

      const accessible = await pairs
        .nth(k)
        .locator("button")
        .getAttribute("aria-description");
      assert.ok(accessible.startsWith("第 " + (k + 1) + " 条依赖，"));
      const source = k % 2 ? "a1" : "a",
        dest = k > 1 ? "b1" : "b";
      const label = (id) =>
        original.data.projects[0].rootTasks.find((t) => t.id === id).name;
      assert.ok(
        accessible.includes(label(source)) && accessible.includes(label(dest)),
      );
      await click(pairs.nth(k).getByRole("button", { name: /解除依赖/ }));
      await btn("依赖 3").waitFor();
      const flash = await dialog.getByText(/已解除依赖/).innerText();
      console.log(flash);
      assert.ok(
        flash.includes("已解除依赖") &&
          flash.includes(label(source)) &&
          flash.includes(label(dest)),
      );
      await click(btn("撤销"));
      await btn("依赖 4").waitFor();
      await click(btn("重做"));
      await click(btn("预览更改"));
      console.log(await dialog.locator(".studioDiff").allInnerTexts());
      await click(btn("确认保存"));
      await dialog.waitFor({ state: "hidden" });
      const target = original.data.projects[0].rootTasks.find(
        (t) => t.id === dest,
      );
      target.predecessors = target.predecessors.filter((e) => e.id !== source);
      const current = await read();
      assert.equal(current.revision, 3);
      assert.deepEqual(current.data, original.data);
    }
  },
  "2027-02-03",
);
