import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
await studio(
  (p) => {
    p.name = "项目";
    p.rootTasks = p.rootTasks.slice(0, 2);
    p.marks = p.rootTasks.map(({ id }, color) => ({
      name: "上线",
      id: "m" + id,
      color,
      date: "2027-01-05",
    }));
    for (const t of p.rootTasks)
      Object.assign(t, {
        owner: "p1",
        start: "2027-01-04",
        rate: 0.5,
        milestoneId: "m" + t.id,
      });
    const a = p.rootTasks.shift();
    p.features = [
      {
        id: "g",
        name: "发布",
        color: 0,
        tasks: [a],
        milestoneId: process.env.STUDIO_MARK_SAME === "1" ? "ma" : "mb",
      },
    ];
    p.rootTasks[0].predecessors = [{ id: "a", lag: 0 }];
  },
  async ({ dialog, btn, read, page }) => {
    page.setDefaultTimeout(12000);
    await btn("退出沉浸排期").click();
    await dialog.waitFor({ state: "hidden" });

    const click = (e) => (process.env.WB_MOBILE === "1" ? e.tap() : e.click());
    const initial = await read();
    const url = new URL(page.url());
    url.searchParams.set("view", "tree");
    await page.goto(url.href);
    await click(page.locator('[data-tree-id="b"] .childName'));
    await click(btn("依赖", page.locator("dialog[open]").first()));
    await click(page.locator('dialog[open] [data-peek="a"]').first());
    const peek = page.locator("dialog[open]:has(.featurePeek)").last();
    await peek.waitFor();
    const lines = await peek
      .locator("p")
      .filter({ hasText: "里程碑" })
      .allInnerTexts();
    console.log(lines);
    assert.deepEqual(await read(), initial);
    if (process.env.STUDIO_MARK_SAME === "1" && lines.length === 1) return;
    assert.equal(lines.length, 2);
    assert.equal(new Set(lines).size, 2);
  },
);
