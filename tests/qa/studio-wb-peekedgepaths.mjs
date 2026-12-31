import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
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
      predecessors: [
        { id: "c", lag: 0 },
        { id: "d", lag: 0 },
      ],
    });
    Object.assign(b, {
      name: "上线",
      owner: "p2",
      start: "2027-01-06",
      predecessors: [{ id: "a", lag: 0 }],
    });
    d.owner = "p2";
    d.start = "2027-01-01";
    p.rootTasks = [c, d, a, b];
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

    const links = peek.locator('[data-peek="c"],[data-peek="d"]');
    const labels = await links.evaluateAll((nodes) =>
      nodes.map((el) => [
        el.innerText,
        el.getAttribute("aria-label"),
        el.title,
      ]),
    );
    console.log(labels);
    await click(peek.locator('[data-peek="d"]'));
    await peek.locator("h3").filter({ hasText: "开发" }).waitFor();
    const target = await peek.innerText();
    console.log(target.slice(0, 260));
    assert.match(target, /2027-01-01/);
    assert.deepEqual(await read(), initial);
    assert.equal(new Set(labels.map((row) => row[0])).size, 2);
    assert.equal(new Set(labels.map((row) => row[1])).size, 2);
  },
);
