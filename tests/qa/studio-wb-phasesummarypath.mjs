import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const local =
  process.env.STUDIO_PHASE_HIDDEN === "1" ? "协作 / 开\u200b发" : "协作 / 开发";
await studio(
  (p, data) => {
    p.name = "主项目";
    data.projects.push({
      ...p,
      id: "q",
      name: "协作",
      from: "2027-01-04",
      to: "2027-01-07",
      phases: [{ id: "external", name: "开发", date: "2027-01-04", color: 1 }],
      rootTasks: [],
    });
    p.phases = [{ id: "local", name: local, date: p.from, color: 0 }];
    p.rootTasks[0].predecessors = [
      { id: "local", lag: 0 },
      { id: "external", lag: 0 },
    ];
  },
  async ({ btn, page, read, dialog }) => {
    const initial = await read();
    await btn("退出沉浸排期").click();
    await dialog.waitFor({ state: "hidden" });
    await btn("特性树", page).click();
    await page.locator('[data-tree-id="a"] .childName').click();
    const editor = page.locator("dialog[open]");
    const summary = editor.locator(".phaseSummary");
    const labels = (await summary.locator("b").innerText())
      .replaceAll("\u200b", "")
      .split(" → ");
    console.log(labels);
    await summary.click();
    await btn("查看原有条件", editor).click();
    const cards = editor.locator(".relEdge");
    await cards.nth(1).waitFor();
    console.log(await cards.allInnerTexts());
    assert.deepEqual(await read(), initial);
    assert.equal(labels.length, 2);
    assert.notEqual(labels[0], labels[1]);
  },
  "2027-01-04",
);
