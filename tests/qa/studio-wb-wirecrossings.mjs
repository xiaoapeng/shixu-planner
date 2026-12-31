import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const mobile = process.env.WB_MOBILE === "1",
  n = 5;
const letters = [..."abcd"];
const batches = letters.map((v) =>
  Array.from({ length: n }, (_, i) => v + (i || "")),
);
const order = batches.flat();
const axes = order.flatMap((id) =>
  batches
    .slice(0, letters.indexOf(id[0]))
    .flat()
    .map((pred) => [pred, id]),
);
await studio(
  (p, d) => {
    d.calendar["2027-02-01"] = false;
    p.from = "2027-01-04";
    p.to = "2027-02-26";
    p.studio = { order, batches, fixed: [] };
    p.rootTasks = order.map((id) => ({
      id,
      name: "任务" + id,
      owner: "p2",
      days: 0.01,
      rate: 0.01,
      start: "2027-01-29",
      actual: id[0] === "a" ? "2027-01-31" : "2027-02-01",
      ...(id[0] === "a"
        ? {}
        : {
            predecessors: axes
              .filter((a) => a[1] === id)
              .map(([pred]) => ({ id: pred, type: "FF", lag: 0 })),
          }),
    }));
  },
  async ({ page, dialog, btn, read }) => {
    page.setDefaultTimeout(6500);
    const click = (e) => (mobile ? e.tap() : e.click());
    await click(btn("全局"));
    for (const letter of "ABCD") await click(btn("折叠" + letter + "批"));
    await page.waitForFunction(
      () =>
        document
          .querySelector(".studioView")
          .style.getPropertyValue("--studio-gutter") === "0px",
    );
    const paths = dialog.locator("[data-studio-edge] .hit");
    assert.equal(await paths.count(), 6);
    async function crossings() {
      // Derive the expected task pairs from the hit rows and original batch membership, independently of the SVG count.
      const points = await paths.evaluateAll((lines) => {
        const samples = new Map();
        for (const line of lines)
          for (let j = 1; j <= 19; j++) {
            const p = line
              .getPointAtLength((line.getTotalLength() * j) / 20)
              .matrixTransform(line.getScreenCTM());
            const x = Math.round(p.x),
              y = Math.round(p.y);
            const hits = document
              .elementsFromPoint(x, y)
              .filter((el) => el.matches("[data-studio-edge] .hit"));
            if (
              hits.length < 2 ||
              hits.length === 6 ||
              !document
                .elementFromPoint(x, y)
                ?.matches("[data-studio-edge] .hit")
            )
              continue;
            const routes = hits
              .map((h) =>
                JSON.parse(h.parentNode.dataset.studioEdge)
                  .map((id) => id[0])
                  .join(""),
              )
              .sort();
            samples.set(routes.join(","), { x, y, routes });
          }
        return Array.from(samples.values());
      });
      console.log("交叉位置", points.length);
      assert.ok(points.length > 0);
      const pairs = dialog.locator(".studioPair");
      for (const { x, y, routes } of points) {
        if (mobile) await page.touchscreen.tap(x, y);
        else await page.mouse.click(x, y);
        await pairs.first().waitFor();
        const expected = axes.filter(([pred, id]) =>
          routes.includes(pred[0] + id[0]),
        );
        const got = [];
        for (let i = 0; i < Math.ceil(expected.length / 40); i++) {
          if (i) await btn("下一页依赖").click();
          got.push(
            ...(await pairs.locator("b").allInnerTexts()).map((s) =>
              Array.from(s.matchAll(/任务([abcd]\d*)/g), (m) => m[1]),
            ),
          );
        }

        assert.deepEqual(got, expected);
        await page.keyboard.press("Escape");
        await pairs.first().waitFor({ state: "hidden" });
      }
    }
    await crossings();
    const related = dialog.getByLabel("只看相关连线", { exact: true });
    await click(related);
    assert.equal(await paths.count(), 3);
    const active = await dialog
      .locator(".studioName[aria-current=true]")
      .evaluate((e) => e.closest("[data-studio-task]").dataset.studioTask);
    assert.equal(active, "d");
    for (const pair of await paths.evaluateAll((els) =>
      els.map((el) => JSON.parse(el.parentNode.dataset.studioEdge)),
    ))
      assert.ok(pair.some((id) => id[0] === active[0]));
    await crossings();
    await click(related);
    const rests = dialog.getByRole("checkbox", { name: "休息日", exact: true });
    await click(rests);
    assert.equal(await paths.count(), 150);
    await click(rests);
    assert.equal(await paths.count(), 6);
    assert.equal((await read()).revision, 2);
  },
  "2027-02-03",
);
