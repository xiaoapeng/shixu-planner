import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";

// All three changes affect studio layout only. Start with an existing layout
// to distinguish a field change from first use of the feature.
const missing = [];
for (const field of ["优先级", "批次", "固定投入"]) {
  await studio(
    (project, data) => {
      const [a, b, c] = project.rootTasks;
      a.owner = b.owner = c.owner = data.people[0].id;
      c.start = "2027-01-08";
      project.studio = {
        order: project.rootTasks.map((t) => t.id),
        batches: field === "批次" ? [[a.id, b.id]] : [],
        fixed: [{ id: c.id, from: c.start, to: c.start, rate: 1 }],
      };
    },
    async ({ page, row, btn, dialog, read }) => {
      const before = await read();
      const original = before.data.projects[0];
      const expected = structuredClone(original.studio);
      if (field === "优先级") {
        await row("a").locator(".studioRank").press("ArrowDown");
        expected.order = ["b", "a", "c", "d"];
      } else if (field === "批次") {
        await row("a").locator(".studioName").click();
        await btn("管理批次").click();
        await btn("全部拆为单项").click();
        expected.batches = [["a"], ["b"]];
      } else {
        // Extending Friday through Saturday preserves the one working day.
        await row("c").locator(".studioFixed").click();
        await dialog.getByLabel("固定结束日期").fill("2027-01-09");
        await btn("应用固定投入").click();
        expected.fixed[0].to = "2027-01-09";
      }
      await btn("预览更改").click();
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
      const after = await read();
      assert.equal(after.revision, before.revision + 1);
      assert.deepEqual(after.data.projects[0], {
        ...original,
        studio: expected,
      });
      await btn("排期工具", page).click();
      await btn("查看历史版本", page).click();
      const diff = page.locator(".versionDiff");
      await diff.waitFor();
      assert.equal(
        await page.getByLabel("原版本").inputValue(),
        String(before.revision),
      );
      assert.equal(
        await page.getByLabel("对比版本").inputValue(),
        String(after.revision),
      );
      const changes = await diff.innerText();
      await btn("全部执行项", page).click();
      const all = await diff.innerText();
      console.log({ field, changes, all });
      const affected = field === "固定投入" ? ["任务c"] : ["任务a", "任务b"];
      if (
        !changes.includes(field) ||
        affected.some((name) => !changes.includes(name))
      )
        missing.push(field);
    },
  );
}
assert.deepEqual(missing, [], "版本对比应能核对沉浸排期变更和受影响的执行项");
