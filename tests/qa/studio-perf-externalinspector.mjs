import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const total = Number(process.env.STUDIO_EXTERNAL_LINKS || 400);
const id = (i) => "src" + String(i).padStart(3, "0");
await studio(
  (p, data) => {
    p.name = "项目";
    const base = p.rootTasks[0];
    const sources = Array.from({ length: total }, (_, i) => ({
      ...base,
      id: id(i),
      name:
        i < 2
          ? "开发"
          : i === 2
            ? "「项目 / 联调→验收」"
            : i === total - 1
              ? "联调→验收"
              : "接口" + i,
      start: "2027-01-04",
      rate: 0.01,
      days: 0.01,
      owner: "p1",
    }));
    data.projects.push({
      ...p,
      id: "extern",
      name: "外部",
      rootTasks: sources,
    });
    p.rootTasks = [
      {
        ...base,
        id: "a",
        name: "上线",
        description: "上线前核对清单",
        owner: "p2",
        start: "2027-01-06",
        predecessors: sources.map((t) => ({ id: t.id, type: "FS", lag: 0 })),
      },
      {
        ...base,
        name: "独立项",
        id: "other",
        owner: "p0",
        start: "2027-01-07",
        predecessors: [{ id: "src000", lag: 0 }],
      },
    ];
  },
  async ({ btn, dialog, read, row, page }) => {
    const original = await read();
    const trigger = row("a").locator(".studioName");
    await page.evaluate(() => {
      document.addEventListener(
        "click",
        () => {
          const start = performance.now();
          const obs = new MutationObserver(() => {
            if (!document.querySelector(".studioInspectorLinks")) return;
            obs.disconnect();
            const render = performance.now();
            requestAnimationFrame(() =>
              requestAnimationFrame(
                () =>
                  (window.inspectPerf = {
                    mount: Math.round(render - start),
                    frames: Math.round(performance.now() - start),
                  }),
              ),
            );
          });
          obs.observe(document.body, { childList: true, subtree: true });
        },
        { once: true, capture: true },
      );
    });
    if (process.env.WB_MOBILE === "1") await trigger.tap();
    else await trigger.press("Enter");
    await page.waitForFunction(() => window.inspectPerf);
    console.log({
      total,
      ...(await page.evaluate(() => window.inspectPerf)),
      ...(await dialog
        .locator(".studioInspectorBody")
        .evaluate((body) => ({
          links: body.querySelectorAll(".studioInspectorLinks p").length,
          height: body.clientHeight,
          description: Math.round(
            body.querySelector("h4").getBoundingClientRect().top -
              body.getBoundingClientRect().top,
          ),
        }))),
    });
    assert.match(
      await dialog.locator(".studioInspectorBody .mdPreview").innerText(),
      /上线前核对清单/,
    );
    const related = btn("查看相关依赖（" + total + "）");
    if (process.env.WB_MOBILE === "1") await related.tap();
    else await related.press("Enter");
    const pairs = dialog.locator(".studioPair");
    await pairs.first().waitFor();
    assert.equal(await pairs.count(), Math.min(40, total));
    assert.equal(await btn("解除依赖", pairs.first()).count(), 0);
    if (total > 40) {
      const search = dialog.getByLabel("搜索依赖", { exact: true });
      await search.fill(id(total - 1));
      assert.equal(await pairs.count(), 1);
      assert.match(await pairs.first().innerText(), /联调→验收/);
    }
    assert.deepEqual(await read(), original);
  },
);
