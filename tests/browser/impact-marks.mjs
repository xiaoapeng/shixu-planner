import assert from "node:assert/strict";
import { studio } from "../qa/studio-wb-fixture.mjs";

// Two projects share a milestone name and date. A third milestone has
// the same name, but its date alone is enough to distinguish it.
await studio(
  (p, data) => {
    const [a, b, c, d] = p.rootTasks;
    Object.assign(a, { owner: "p2", start: "2027-01-04" });
    b.name = c.name = "验收";
    for (const [task, owner] of [
      [b, "p0"],
      [c, "p1"],
      [d, "p3"],
    ]) {
      Object.assign(task, {
        owner,
        start: "2027-01-05",
        milestoneId: "m" + task.id,
        predecessors: [{ id: a.id, lag: 0 }],
      });
    }
    p.rootTasks = [a, b];
    p.marks = [{ id: "mb", name: "上线", date: "2027-01-05", color: 0 }];
    data.projects.push({
      id: "other",
      name: "协作项目",
      from: p.from,
      to: p.to,
      features: [],
      phases: [],
      rootTasks: [c, d],
      marks: [
        { id: "mc", name: "上线", date: "2027-01-05", color: 1 },
        { id: "md", name: "上线", date: "2027-01-06", color: 2 },
      ],
    });
  },
  async ({ page, row, btn, read, dialog }) => {
    const initial = await read();
    const bar = row("a").locator(".studioBar");
    await bar.press("ArrowRight");
    await bar.press("ArrowRight");
    await btn("预览更改").click();
    await btn("确认保存").click();
    const impact = page.locator(".impact");
    await impact.waitFor();
    for (const [title, label] of [
      [initial.data.projects[0].name + " / 验收", "上线 · 2027-01-05（mb）"],
      ["协作项目 / 验收", "上线 · 2027-01-05（mc）"],
      ["任务d", "上线 · 2027-01-06"],
    ]) {
      const card = impact.locator(".impactStep").filter({
        has: page.getByText(title, { exact: true }),
      });
      assert.equal(await card.locator("p.red").innerText(), "晚于" + label);
    }
    assert.deepEqual(await read(), initial);
    await btn("保存并顺延 3 项", page).click();
    await dialog.waitFor({ state: "hidden" });
    const saved = await read();
    assert.equal(saved.revision, initial.revision + 1);
    for (const [i, project] of saved.data.projects.entries()) {
      assert.deepEqual(project.marks, initial.data.projects[i].marks);
      for (const task of project.rootTasks) {
        if (task.id === "a") continue;
        assert.equal(task.start, "2027-01-07");
        assert.equal(task.milestoneId, "m" + task.id);
      }
    }
  },
);

// Only one of two identical-looking acceptance tasks moves. Its namesake
// and the other development task are both outside the review's visible rows.
await studio(
  (p) => {
    for (const task of p.rootTasks) {
      const dev = ["a", "d"].includes(task.id);
      Object.assign(task, {
        name: dev ? "开发" : "验收",
        owner: dev ? "p2" : "p0",
        start: dev ? "2027-01-04" : "2027-01-05",
        days: 0.5,
        rate: 0.5,
      });
    }
    p.rootTasks[1].predecessors = [{ id: "a", lag: 0 }];
  },
  async ({ page, row, btn, read, dialog }) => {
    const initial = await read();
    await row("a").locator(".studioBar").press("ArrowRight");
    await btn("预览更改").click();
    await btn("确认保存").click();
    const impact = page.locator(".impact");
    await impact.waitFor();
    const prefix = initial.data.projects[0].name + " / ";
    const source = prefix + "开发 · 编号 a";
    const summary = await impact.locator(".impactSummary").innerText();
    const cause = await impact.locator(".impactCause").innerText();
    assert.ok(summary.includes(source));
    assert.ok(cause.includes(source));
    assert.deepEqual(
      await impact.locator(".impactTitle strong").allInnerTexts(),
      [prefix + "验收 · 编号 b"],
    );
    assert.deepEqual(await read(), initial);
    await btn("保存并顺延 1 项", page).click();
    await dialog.waitFor({ state: "hidden" });
    const saved = await read();
    assert.equal(saved.revision, initial.revision + 1);
    assert.deepEqual(
      saved.data.projects[0].rootTasks.map((t) => [t.id, t.start]),
      [
        ["a", "2027-01-05"],
        ["b", "2027-01-06"],
        ["c", "2027-01-05"],
        ["d", "2027-01-04"],
      ],
    );
  },
);
