import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
await studio(
  (p, data) => {
    p.name = "主项目";
    p.rootTasks[3].name = "验收";
    for (const [i, name] of [
      "协作",
      "协作",
      "当前项目",
      "全组项目",
    ].entries()) {
      data.projects.push({
        ...p,
        id: "q" + i,
        name,
        phases: [{ id: "s" + i, name: "开发", date: p.from, color: 1 }],
        rootTasks: [{ ...p.rootTasks[0], id: "t" + i, name: "功能" }],
      });
    }
  },
  async ({ btn, page, read }) => {
    await btn("退出沉浸排期").click();
    await btn("特性树", page).click();
    await page.locator('[data-tree-id="d"] .childName').click();
    const editor = page.locator("dialog[open]");
    await btn("依赖", editor).click();
    const options = async (name) =>
      editor
        .getByLabel(name, { exact: true })
        .locator("option")
        .evaluateAll((nodes) => nodes.map((n) => n.textContent));
    const phases = await options("阶段所属项目");
    await btn("按树多选", editor).click();
    const projects = await options("筛选依赖项目");
    console.log({ phases, projects });
    for (const id of ["q0", "q1", "q3"]) {
      await editor.getByLabel("筛选依赖项目").selectOption(id);
      const actual = await editor
        .locator(".relPick input")
        .evaluateAll((ns) => ns.map((n) => n.getAttribute("aria-label")));
      console.log(id, actual);
      assert.equal(actual.length, 1);
    }
    assert.equal((await read()).revision, 2);
    for (const list of [projects, phases])
      assert.equal(new Set(list).size, list.length);
  },
);
