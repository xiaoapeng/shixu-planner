import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
await studio(
  (p, data) => {
    p.name = "主项目";
    for (const id of ["a", "b"])
      data.projects.push({
        ...p,
        id: "q" + id,
        name: "协作",
        from: "2027-01-04",
        to: "2027-01-07",
        phases: [{ id: "s" + id, name: "开发", date: "2027-01-04", color: 1 }],
        rootTasks: [],
      });
    Object.assign(p.rootTasks[3], {
      name: "验收",
      owner: "p0",
      start: "2027-01-12",
      predecessors: [
        { id: "sa", lag: 0 },
        { id: "sb", lag: 0 },
      ],
    });
  },
  async ({ btn, page, read }) => {
    await btn("退出沉浸排期").click();
    await btn("特性树", page).click();
    await page.locator('[data-tree-id="d"] .childName').click();
    const editor = page.locator("dialog[open]");
    await btn("依赖", editor).click();
    await btn("查看原有条件", editor).click();
    const cards = editor.locator(".relEdge");
    await cards.nth(1).waitFor();
    const options = async (label) =>
      editor
        .getByLabel(label, { exact: true })
        .locator("option")
        .evaluateAll((nodes) =>
          nodes.filter((n) => n.value).map((n) => n.textContent),
        );
    const projects = await options("阶段所属项目"),
      phases = await options("阶段截止");
    console.log({ projects, phases });
    const shown = await cards.allInnerTexts();
    console.log(shown);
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
      { id: "sa", lag: 0 },
      { id: "sb", lag: 1 },
    ]);
    for (const list of [projects, phases]) {
      assert.ok(list.length >= 2);
      assert.equal(new Set(list).size, list.length);
    }
    assert.notEqual(shown[0], shown[1]);
    assert.equal(labels.length, 2);
    assert.ok(labels[0].length >= 3);
    for (const [i, key] of labels[0].entries())
      assert.notDeepEqual(key, labels[1][i]);
  },
);
