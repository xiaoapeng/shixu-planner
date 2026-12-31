import assert from "node:assert/strict";
import { studio } from "../qa/studio-wb-fixture.mjs";

await studio(
  (p, data) => {
    for (const [id, name] of Object.entries({
      a: "协作",
      b: "协作",
      c: "当前项目",
      d: "全组项目",
    })) {
      data.projects.push({
        ...p,
        id: "q" + id,
        name,
        rootTasks: [{ ...p.rootTasks[0], id: "t" + id, name: "功能" }],
        from: "2027-01-04",
        to: "2027-01-07",
        phases: [{ id: "s" + id, name: "开发", date: "2027-01-04", color: 1 }],
      });
    }
    Object.assign(p.rootTasks[3], {
      name: "验收",
      start: "2027-01-12",
      owner: "p0",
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
    assert.match(await editor.locator(".phaseSummary").innerText(), /sa.*sb/s);
    await btn("依赖", editor).click();
    assert.match(await editor.locator(".bandChoice").innerText(), /sa.*sb/s);
    await btn("查看原有条件", editor).click();
    const projects = editor.getByLabel("阶段所属项目");
    const deadline = editor.getByLabel("阶段截止", { exact: true });
    await btn("按树多选", editor).click();
    const filter = editor.getByLabel("筛选依赖项目");
    for (const select of [filter, projects]) {
      const options = await select.locator("option").allTextContents();
      assert.equal(new Set(options).size, options.length, options.join("、"));
    }
    for (const id of ["a", "b", "c", "d"]) {
      await filter.selectOption("q" + id);
      const option = await filter.locator("option:checked").textContent();
      assert.match(option, new RegExp("q" + id));
      assert.equal(await editor.locator(".relTree strong").innerText(), option);
      assert.equal(await editor.locator(".relPick input").count(), 1);
    }
    await btn("完成选择", editor).click();
    for (const id of ["a", "b"]) {
      const phase = "s" + id;
      const project = "q" + id;
      assert.match(
        await projects.locator(`option[value="${project}"]`).innerText(),
        new RegExp(project),
      );
      await projects.selectOption(project);
      assert.match(
        await editor.locator(`[data-band-phase="${phase}"]`).innerText(),
        new RegExp(phase),
      );
      assert.match(
        await deadline.locator(`option[value="${phase}"]`).innerText(),
        new RegExp(phase),
      );
      const card = editor.locator(".relEdge").filter({ hasText: phase });
      assert.equal(await card.count(), 1);
      for (const role of ["button", "combobox", "spinbutton"]) {
        assert.equal(
          await card.getByRole(role, { name: new RegExp(phase) }).count(),
          1,
        );
      }
    }
    await editor.getByRole("spinbutton", { name: /sb.*间隔工作日/ }).fill("1");
    await btn("保存", editor).click();
    await editor.waitFor({ state: "hidden" });
    const latest = await read();
    assert.equal(latest.revision, 3);
    assert.deepEqual(latest.data.projects[0].rootTasks[3].predecessors, [
      { id: "sa", lag: 0 },
      { id: "sb", lag: 1 },
    ]);
  },
);
console.log("同名项目的阶段可按编号选择，摘要、原有条件及操作均对应正确阶段");
