import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const mobile = process.env.WB_MOBILE === "1",
  n = 7;
const before = Array.from({ length: n }, (_, i) => (i ? "a" + i : "a")),
  after = before.slice(0, 6).map((id) => id.replace("a", "b"));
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
          : {
              predecessors: before
                .filter((v) => id !== "b" || v !== "a1")
                .map((v) => ({ id: v, type: "FF", lag: v === "a" ? 2 : 0 })),
            }),
      };
    });
  },
  async ({ page, btn, dialog, read, openStudio }) => {
    page.setDefaultTimeout(6000);
    const click = (e) => (mobile ? e.tap() : e.click());
    await click(btn("全局"));
    for (const name of ["A", "B"]) await click(btn("折叠" + name + "批"));
    // Folding removes the vertical scrollbar. Read the pointer position only
    // after ResizeObserver has released its gutter and the SVG has resized.

    await page.waitForFunction(() => {
      const view = document.querySelector(".studioView");
      return view?.style.getPropertyValue("--studio-gutter") === "0px";
    });
    const lines = dialog.locator("[data-studio-edge] .hit");
    async function inspect(expected) {
      const groups = await lines.evaluateAll((list) =>
        list.map((el) => [
          el.parentNode.getAttribute("class"),
          Number(el.parentNode.dataset.studioCount ?? 1),
        ]),
      );
      console.log(groups.slice(0, 3), groups.length);
      assert.equal(
        groups.reduce((s, [, k]) => s + k, 0),
        expected,
      );
      assert.equal(groups.length, expected === 41 ? 2 : 40);
      assert.equal(
        groups.reduce((sum, [kind, k]) => sum + (kind === "danger" ? k : 0), 0),
        6,
      );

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
      assert.equal(size, expected, "命中的连线必须保留全部依赖");
      if (mobile) await page.touchscreen.tap(x, y);
      else await page.mouse.click(x, y);
      const pairs = dialog.locator(".studioPair");
      await pairs.first().waitFor();
      console.log(await pairs.count());
      const total = expected;
      const keys = () =>
        pairs
          .locator("b")
          .evaluateAll((els) =>
            els.map((el) =>
              Array.from(
                el.textContent.matchAll(/任务([ab]\d*)/g),
                (m) => m[1],
              ).join(">"),
            ),
          );
      const first = await keys();
      const expectedPairs = after
        .flatMap((b) =>
          before
            .filter((a) => !(b === "b" && a === "a1"))
            .map((a) => a + ">" + b),
        )
        .slice(0, total);
      assert.deepEqual(first, expectedPairs.slice(0, 40));
      assert.equal(await pairs.count(), Math.min(total, 40));
      if (total > 40) {
        const pager = dialog.getByLabel("依赖页码", { exact: true });
        const pages = Math.ceil(total / 40);
        assert.equal(await pager.locator("option").count(), pages);
        await pager.selectOption(String(pages));
        assert.equal(await pairs.count(), total - (pages - 1) * 40);
        assert.deepEqual(await keys(), expectedPairs.slice(40));
        assert.ok(await btn("下一页依赖").isDisabled());
      }
      return pairs.last();
    }
    const last = await inspect(41);
    const title = await last.locator("b").innerText();
    console.log(title);
    const [source, target] = [...title.matchAll(/任务([ab]\d*)/g)].map(
      (v) => v[1],
    );
    assert.equal(source, before.at(-1));
    assert.equal(target, after.at(-1));
    await click(last.getByRole("button", { name: "解除依赖" }));
    await btn("依赖 40").waitFor();
    await inspect(40);
    await page.keyboard.press("Escape");
    await click(btn("撤销"));
    await btn("依赖 41").waitFor();
    assert.equal(await (await inspect(41)).locator("b").innerText(), title);
    await page.keyboard.press("Escape");
    await click(btn("重做"));
    await btn("依赖 40").waitFor();
    assert.equal(await lines.count(), 40);
    assert.equal((await read()).revision, 2);
    await click(btn("预览更改"));
    await click(btn("确认保存"));
    await dialog.waitFor({ state: "hidden" });
    const saved = await read();
    assert.equal(saved.revision, 3);
    const savedTasks = saved.data.projects[0].rootTasks;
    for (const task of savedTasks.slice(n))
      assert.deepEqual(
        task.predecessors.map((v) => v.id),
        before.filter(
          (id) =>
            !(id === "a1" && task.id === "b") &&
            !(id === source && task.id === target),
        ),
      );
    await page.reload();
    await openStudio();
    await click(btn("全局"));
    assert.equal(await lines.count(), 40);
  },
  "2027-02-03",
);
