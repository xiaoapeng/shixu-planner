import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const total = Number(process.env.STUDIO_PAGE_COUNT || 81);
assert.ok([39, 40, 41, 79, 80, 81, 99].includes(total));
const id = (i) => (i ? "src" + String(i).padStart(3, "0") : "a");
await studio(
  (p) => {
    p.name = "项目";
    const base = p.rootTasks[0];
    const sources = Array.from({ length: total }, (_, i) => ({
      ...base,
      id: id(i),
      name: i < 2 ? "开发" : i === total - 1 ? "联调→验收" : "接口" + i,
      start: "2027-01-04",
      rate: 0.01,
      days: 0.01,
      owner: "p1",
    }));
    p.rootTasks = [
      ...sources,
      {
        ...base,
        id: "last",
        name: "上线",
        owner: "p2",
        start: "2027-01-06",
        predecessors: sources.map((t) => ({ id: t.id, type: "FS", lag: 0 })),
      },
    ];
  },
  async ({ btn, page, dialog, read }) => {
    const original = await read();
    await btn("依赖 " + total).click();
    const pairs = dialog.locator(".studioPair"),
      search = dialog.getByLabel("搜索依赖", { exact: true }),
      pager = dialog.getByLabel("依赖页码", { exact: true });
    await pairs.first().waitFor();
    const titles = () => pairs.locator("b").allInnerTexts();
    const seen = [];
    const rounds = Math.ceil(total / 40);
    for (let i = 1; i <= rounds; i++) {
      if (i > 1) await btn("下一页依赖").click();
      const n = await pairs.count();
      assert.equal(n, Math.min(40, total - (i - 1) * 40));
      seen.push(...(await titles()));
      const label = await pairs
        .first()
        .locator("button")
        .getAttribute("aria-description");
      assert.ok(label.startsWith("第 " + ((i - 1) * 40 + 1) + " 条依赖，"));
    }
    assert.equal(new Set(seen).size, total);
    if (total <= 40) {
      assert.equal(await pager.count(), 0);
      assert.equal(await search.count(), 0);
      assert.deepEqual(await read(), original);
      return;
    }
    await btn("上一页依赖").click();
    await pager.selectOption(String(rounds));
    for (const [width, height] of [
      [320, 568],
      [568, 320],
      [390, 844],
      [844, 390],
      [1280, 650],
    ]) {
      await page.setViewportSize({ width, height });
      await page.evaluate(
        () =>
          new Promise((r) =>
            requestAnimationFrame(() => requestAnimationFrame(r)),
          ),
      );
      const box = await dialog
        .locator(".studioRelationBrowser")
        .evaluate((el) => {
          const rows = el.querySelector(".studioRelationRows");
          return {
            width: el.clientWidth,
            total: el.scrollWidth,
            height: rows.clientHeight,
            rowWidth: rows.clientWidth,
            content: rows.scrollWidth,
            top: rows.getBoundingClientRect().top,
            bottom: rows.getBoundingClientRect().bottom,
          };
        });
      console.log(
        width,
        box.width,
        box.total,
        box.height,
        box.rowWidth,
        box.content,
        box.top,
        box.bottom,
      );
      assert.ok(
        box.total <= box.width + 1 &&
          box.content <= box.rowWidth + 1 &&
          box.height >= 40,
      );
      assert.equal(await pager.inputValue(), String(rounds));
    }
    await search.fill("未命中");
    assert.equal(await pairs.count(), 0);
    await search.press("Escape");
    assert.equal(await search.inputValue(), "");
    assert.equal(await pager.inputValue(), "1");
    assert.deepEqual(await titles(), seen.slice(0, 40));
    await search.fill("开发");
    assert.equal(await pairs.count(), 2);
    await search.fill("sRc040");
    assert.deepEqual(await titles(), [seen[40]]);
    await page.keyboard.press("Escape");
    assert.equal(await search.inputValue(), "");
    await page.keyboard.press("Escape");
    await pairs.first().waitFor({ state: "hidden" });
    assert.deepEqual(await read(), original);
  },
);
