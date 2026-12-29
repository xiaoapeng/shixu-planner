import { withGroup } from "./whitebox-group.mjs";
import { sample } from "../../src/domain/sample.ts";
import { groupRisks } from "../../src/domain/dependencies.ts";
import assert from "node:assert/strict";
await withGroup(async ({ page, group, url, seed }) => {
  const d = sample(),
    p = d.projects[0];
  d.projects = [p];
  p.features = [];
  const pre = {
    name: "上游",
    id: "pre",
    owner: "p0",
    start: "2027-01-12",
    days: 1,
    rate: 1,
  };
  const post = {
    ...pre,
    start: "2027-01-11",
    id: "post",
    name: "仅前置",
    predecessors: [{ id: "pre", lag: 0, type: "FS" }],
  };
  const late = {
    ...post,
    id: "late",
    name: "双重风险",
    owner: "p1",
    phaseDeadline: { id: p.phases[0].id, advance: 0 },
  };
  p.rootTasks = [pre, post, late];
  const risks = groupRisks(d);
  for (const task of [post, late])
    assert.equal(risks.get(task.id).violations.length, 1);
  await seed(d);
  for (const view of ["tree", ""]) {
    await page.goto(
      url + "/?" + new URLSearchParams({ group, project: p.id, view }),
    );
    const btn = (name) => page.getByRole("button", { name, exact: true });
    await btn("筛选").click();
    const panel = page.locator('[data-dimension="flags"]');
    console.log(view, await panel.innerText());
    await btn("前置冲突").click();
    const result = await page.locator(".filterFooter strong").innerText();
    console.log(result);
    if (parseInt(result) !== 2) process.exitCode = 1;
  }
});
