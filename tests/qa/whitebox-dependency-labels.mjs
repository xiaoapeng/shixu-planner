import { withGroup } from "./whitebox-group.mjs";
import { sample } from "../../src/domain/sample.ts";
import assert from "node:assert/strict";
for (const mode of ["branch", "mark", "samePath"])
  await withGroup(async ({ seed, page, url, group, read }) => {
    const data = sample(),
      p = data.projects[0];
    data.projects = [p];
    const task = {
      name: "接口验收",
      owner: "",
      start: "2027-01-04",
      days: 1,
      rate: 1,
    };
    p.features = ["移动端", "网页端"].map((name, i) => ({
      name,
      id: "parent" + i,
      color: i,
      tasks: [{ ...task, id: "source" + i }],
    }));
    if (mode === "samePath") {
      p.features[0].tasks.push(...p.features[1].tasks);
      p.features.pop();
    }
    p.marks = [
      { name: "提测", color: 1, date: "2027-01-11", id: "mark0" },
      { name: "提测", color: 1, date: "2027-01-21", id: "mark1" },
    ];
    p.rootTasks = [
      { ...task, name: "统一上线", id: "dest", start: "2027-01-08" },
    ];
    await seed(data);
    await page.goto(
      url + "/?" + new URLSearchParams({ group, project: p.id, view: "tree" }),
    );
    await page.locator('[data-tree-id="dest"] .childName').click();
    const dlg = page.getByRole("dialog");
    await dlg.getByRole("button", { name: "依赖", exact: true }).click();
    if (mode === "mark") {
      await dlg.getByLabel("关联里程碑").selectOption("mark0");
      p.rootTasks[0].milestoneId = "mark1";
    } else {
      const select = dlg.getByLabel("添加前置项");
      console.log(
        await select.locator("option[value^=source]").allTextContents(),
      );
      await select.selectOption("source0");
      p.rootTasks[0].predecessors = [{ id: "source1", type: "FS", lag: 0 }];
    }
    await seed(data);
    const fields = dlg.locator(".draftOptions textarea");
    await fields.first().waitFor({ timeout: 18000 });
    const labels = await fields.evaluateAll((list) =>
      list.map((el) => el.value),
    );
    console.log(labels);
    assert.equal(labels.length, 2);
    if (labels[0] === labels[1]) process.exitCode = 1;
    await dlg.getByRole("button", { name: /采用最新值/ }).click();
    await dlg.locator('input[maxlength="80"]').first().fill("确认上线");
    await dlg.getByRole("button", { name: "保存", exact: true }).click();
    await dlg.waitFor({ state: "hidden" });
    const result = (await read()).data.projects[0].rootTasks[0];
    if (mode === "mark") assert.equal(result.milestoneId, "mark1");
    else assert.equal(result.predecessors[0].id, "source1");
  });
