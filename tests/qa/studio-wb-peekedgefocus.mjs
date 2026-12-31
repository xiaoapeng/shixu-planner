import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const remove = process.env.STUDIO_PEEK_REMOVE === "1";
const prior = { id: "c", type: "SS", lag: 0 };
await studio(
  (p) => {
    const [a, b, c, d] = p.rootTasks;
    for (const t of [c, d])
      Object.assign(t, {
        name: "开发",
        owner: "p1",
        rate: 0.5,
        start: "2027-01-04",
      });
    Object.assign(a, {
      name: "验收",
      owner: "p0",
      start: "2027-01-05",
      predecessors: remove ? [prior] : [],
    });
    Object.assign(b, {
      name: "上线",
      owner: "p2",
      start: "2027-01-06",
      predecessors: [{ id: "a", lag: 0 }],
    });
    d.owner = "p2";
    d.start = "2027-01-01";
    p.rootTasks = [c, d, b];
    p.features = [
      {
        id: "g",
        color: 0,
        name: "发布",
        tasks: [a],
        predecessors: [{ id: "c", lag: 0 }],
      },
    ];
  },
  async ({ dialog, btn, read, page, save }) => {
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

    const rule = peek.locator(".peekRule").filter({ hasText: "继承自" });
    const link = rule.locator('[data-peek="c"]');
    await click(link);
    await peek.locator("h3").filter({ hasText: "开发" }).waitFor();
    const latest = structuredClone(initial.data);
    latest.projects[0].rootTasks[0].name = "开发新版";
    latest.projects[0].features[0].tasks[0].predecessors = remove
      ? []
      : [prior];
    await save(latest);
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await peek.locator("h3").filter({ hasText: "开发新版" }).waitFor();
    await click(peek.locator(".peekPrev"));
    await link.waitFor();
    const focus = await page.evaluate(
      () =>
        document.activeElement.closest(".peekRule")?.innerText ||
        document.activeElement.className,
    );
    console.log({
      focus,
      entries: await peek.locator(".peekRule").allInnerTexts(),
    });
    assert.equal((await read()).revision, 3);
    assert.ok(await link.evaluate((el) => document.activeElement === el));
  },
);
