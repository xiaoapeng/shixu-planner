import assert from "node:assert/strict";
import { schedule } from "../../src/domain/plan.ts";
import { studio } from "../qa/studio-wb-fixture.mjs";

// The same Friday-to-Monday change costs two workdays when Saturday is
// a make-up day and the new owner can spend only 0.4 per working day.
const start = "2027-01-29";
for (const [occupied, saturday, delay] of [
  [0.5, false, 1],
  [0.6, true, 2],
  [0.5, false, 0],
]) {
  const end = delay ? "2027-02-01" : start;
  await studio(
    (project, data) => {
      if (saturday) data.calendar["2027-01-30"] = true;
      Object.assign(project.rootTasks[0], { owner: "p0", start });
      data.projects.push({
        id: "other",
        name: "平行项目",
        from: start,
        to: "2027-02-28",
        marks: [],
        phases: [],
        features: [],
        rootTasks: [
          { id: "ext", name: "巡检", start, owner: "p2", rate: occupied, days: 2 },
        ],
      });
    },
    async ({ dialog, row, btn, read }) => {
      const initial = await read();
      const name = delay ? "周宁" : "陈宇";
      await row("a").locator(".studioOwner").click();
      const candidate = btn("分给" + name);
      await candidate.getByText(/按余量改派|保留原排期/).waitFor();
      const estimate = await candidate.innerText();
      const cost = "晚 " + delay + " 工作日";
      if (delay) assert.ok(estimate.includes(cost), estimate);
      else assert.match(estimate, /保留原排期/);
      await candidate.click();
      await btn("预览更改").click();
      const diff = dialog.locator(".studioDiff").filter({ hasText: "任务a" });
      const text = await diff.innerText();
      assert.ok(text.includes(`现 · ${name} · ${start} – ${end}`), text);
      if (delay) assert.ok(text.includes("较原计划" + cost), text);
      else assert.doesNotMatch(text, /较原计划晚/);
      assert.equal((await read()).revision, initial.revision);
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
      const { data, revision } = await read();
      assert.equal(revision, initial.revision + 1);
      assert.deepEqual(data.projects[1], initial.data.projects[1]);
      const task = data.projects[0].rootTasks[0];
      assert.equal(task.owner, delay ? "p2" : "p1");
      assert.equal(schedule(task, data.calendar).end, end);
    },
  );
}
console.log("改派预览与候选交期一致，跨周末、周六补班和保期均已回读");
