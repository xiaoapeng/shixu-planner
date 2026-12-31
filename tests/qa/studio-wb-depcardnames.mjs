import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
await studio(
  (p) => {
    p.name = "项目";
    const [a, b, , d] = p.rootTasks;
    for (const x of [a, b])
      Object.assign(x, {
        name: "开发",
        owner: x === a ? "p1" : "p2",
        start: "2027-01-04",
        days: 1.2,
        delivery: {
          testDays: 2,
          unit: "work",
          repair: 0.2,
          strategy: "parallel",
        },
      });
    Object.assign(d, {
      name: "验收",
      owner: "p0",
      start: "2027-01-12",
      predecessors: [
        { id: "a", lag: 0 },
        { id: "b", lag: 0 },
      ],
    });
  },
  async ({ btn, page, read }) => {
    await btn("退出沉浸排期").click();
    await btn("特性树", page).click();
    await page.locator('[data-tree-id="d"] .childName').click();
    const editor = page.locator("dialog[open]");
    await btn("依赖", editor).click();
    const cards = editor.locator(".relEdge");
    await cards.nth(1).waitFor();
    const labels = await cards.evaluateAll((nodes) =>
      nodes.map((n) =>
        Array.from(
          n.querySelectorAll(
            ".relHead button[aria-label],.relParams select,.relParams input,label select",
          ),
        ).map((c) => [
          c.getAttribute("aria-label"),
          c.getAttribute("aria-description"),
          c
            .getAttribute("aria-describedby")
            ?.split(/\s+/u)
            .map((id) => document.getElementById(id)?.textContent)
            .join(" "),
        ]),
      ),
    );
    console.log(JSON.stringify(labels));
    console.log((await cards.first().ariaSnapshot()).slice(0, 480));
    await cards.nth(1).locator("input[type=number]").fill("1");
    await btn("保存", editor).click();
    await editor.waitFor({ state: "hidden" });
    const after = await read();
    assert.equal(after.revision, 3);
    assert.deepEqual(after.data.projects[0].rootTasks[3].predecessors, [
      { id: "a", lag: 0 },
      { id: "b", lag: 1 },
    ]);
    assert.equal(labels.length, 2);
    assert.ok(labels[0].length >= 4);
    for (const [i, key] of labels[0].entries())
      assert.notDeepEqual(key, labels[1][i]);
  },
);
