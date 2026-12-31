import assert from "node:assert/strict";
import { studio } from "../qa/studio-wb-fixture.mjs";

const pairs = [
  { names: ["开发", "开\u200b发"], ids: ["a", "b"] },
  { names: ["Café", "Cafe\u0301"], ids: ["c", "d"] },
];
const queries = pairs.flatMap(({ names, ids }) =>
  names.map((query) => [query, ids]),
);

async function check(view, input, results, all) {
  for (const [query, ids] of [...queries, ["", all]]) {
    await input.fill(query);
    assert.equal(await input.inputValue(), query, view + "保留搜索原文");
    assert.deepEqual(await results(), ids, view + "搜索「" + query + "」");
  }
}

await studio(
  (project) => {
    const names = pairs.flatMap((pair) => pair.names);
    project.rootTasks.forEach((task, i) => (task.name = names[i]));
    project.rootTasks.push({ ...project.rootTasks[0], id: "e", name: "验收" });
  },
  async ({ btn, page, read }) => {
    await btn("退出沉浸排期").click();
    await btn("特性树", page).click();
    await page.locator('[data-tree-id="e"] .childName').click();
    const editor = page.locator("dialog[open]");
    await btn("依赖", editor).click();
    await btn("按树多选", editor).click();
    await check(
      "前置项",
      editor.getByLabel("搜索前置项"),
      async () => {
        const labels = await editor.locator(".relPick").allInnerTexts();
        return labels.map((text) => text.match(/（(\w+)）/)?.[1]).sort();
      },
      [..."abcd"],
    );
    await btn("取消", editor).click();
    await editor.waitFor({ state: "hidden" });
    for (const view of ["特性树", "时间轴"]) {
      if (view === "时间轴") await btn(view, page).click();
      await btn("筛选", page).click();
      await check(
        view,
        page.getByLabel("搜索特性", { exact: true }),
        () =>
          page
            .locator(".sheet [data-rel-row]")
            .evaluateAll((list) => list.map((el) => el.dataset.relRow).sort()),
        [..."abcde"],
      );
      await btn("完成筛选", page).click();
    }
    assert.equal((await read()).revision, 2);
  },
);
console.log("前置项、特性树与时间轴可检索同形名称，保留输入原文及不同任务编号");

await studio(
  (project) => {
    project.name = "项目";
    project.rootTasks.forEach((task, i) => {
      task.name = ["开发", "开发", "开发（a）", "验收"][i];
      task.start = i === 3 ? "2027-01-05" : "2027-01-04";
    });
  },
  async ({ btn, page, read }) => {
    await btn("退出沉浸排期").click();
    await btn("特性树", page).click();
    await page.locator('[data-tree-id="d"] .childName').click();
    const editor = page.locator("dialog[open]");
    await btn("依赖", editor).click();
    await btn("按树多选", editor).click();
    const input = editor.getByLabel("搜索前置项");
    const paths = () =>
      editor
        .locator(".relPick input")
        .evaluateAll((elements) =>
          elements.map((element) => element.getAttribute("aria-label")),
        );
    const all = await paths();
    const [a, b, c] = all;
    assert.deepEqual(all, [
      "项目 / 开发（a）",
      "项目 / 开发（b）",
      "项目 / 开发（a）（c）",
    ]);
    for (const query of [a, "开发（a）", b, c, "开发（a）（c）", "开发", ""]) {
      await input.fill(query);
      assert.deepEqual(
        await paths(),
        all.filter((path) => path.includes(query)),
        query,
      );
    }
    await input.fill(a);
    await editor.getByRole("checkbox", { name: a, exact: true }).check();
    await input.fill(c);
    assert.equal(
      await editor.getByRole("checkbox", { name: c, exact: true }).isChecked(),
      false,
    );
    await btn("完成选择", editor).click();
    await btn("保存", editor).click();
    await editor.waitFor({ state: "hidden" });
    const { revision, data } = await read();
    assert.equal(revision, 3);
    const target = data.projects[0].rootTasks.find((task) => task.id === "d");
    assert.deepEqual(
      target.predecessors.map((edge) => edge.id),
      ["a"],
    );
  },
);
console.log("复制带编号的前置路径可找到原项，保存后仍指向所选编号");

await studio(
  (project) => {
    project.name = "项目";
    for (const task of project.rootTasks.slice(0, 2))
      Object.assign(task, {
        name: "开发",
        owner: task.id === "a" ? "p1" : "p2",
        start: "2027-01-04",
        days: 1.2,
        delivery: {
          testDays: 2,
          unit: "work",
          repair: 0.2,
          strategy: "parallel",
        },
      });
    Object.assign(project.rootTasks[3], {
      name: "验收",
      owner: "p0",
      start: "2027-01-12",
      predecessors: ["a", "b"].map((id) => ({ id, lag: 0 })),
    });
  },
  async ({ btn, page, read }) => {
    await btn("退出沉浸排期").click();
    await btn("特性树", page).click();
    await page.locator('[data-tree-id="d"] .childName').click();
    const editor = page.locator("dialog[open]");
    await btn("依赖", editor).click();
    for (const id of ["a", "b"]) {
      const card = editor
        .locator(".relEdge")
        .filter({ has: page.locator('[data-peek="' + id + '"]') });
      const path = "项目 / 开发（" + id + "）";
      const descriptions = await card
        .locator("button, select, input")
        .evaluateAll((controls) =>
          controls.map((control) => [
            control.getAttribute("aria-label"),
            document.getElementById(control.getAttribute("aria-describedby"))
              ?.textContent,
          ]),
        );
      assert.equal(descriptions.length, 5);
      for (const [name, description] of descriptions)
        assert.ok(
          name.includes(path) || description === path,
          name + " 应能区分 " + path,
        );
      if (id === "b") await card.getByRole("spinbutton").fill("1");
    }
    await btn("保存", editor).click();
    await editor.waitFor({ state: "hidden" });
    const { data } = await read();
    assert.deepEqual(data.projects[0].rootTasks[3].predecessors, [
      { id: "a", lag: 0 },
      { id: "b", lag: 1 },
    ]);
  },
);
console.log("同名前置项的五类控件可按路径区分，修改间隔只更新所选项");
