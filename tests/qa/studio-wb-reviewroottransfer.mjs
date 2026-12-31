import assert from "node:assert/strict";
import { withGroup } from "./whitebox-group.mjs";
import { sample } from "../../src/domain/sample.ts";
await withGroup(async ({ page, seed, read, url, group }) => {
  const d = sample(),
    p = d.projects[0];
  d.projects = [p];
  d.calendar = {};
  d.people[0].name = "原负责人";
  Object.assign(p, {
    from: "2027-01-01",
    to: "2027-03-31",
    marks: [],
    phases: [],
    features: [],
    rootTasks: [
      {
        id: "a",
        name: "联调",
        owner: d.people[0].id,
        days: 1,
        rate: 1,
        start: "2027-01-04",
      },
    ],
  });
  p.features = [
    { id: "left", name: "平台", color: 1, tasks: [] },
    { id: "right", name: "平台", color: 1, tasks: [] },
    { id: "g", name: "接口", color: 1, parentId: "left", tasks: p.rootTasks },
  ];
  p.rootTasks = [];
  await seed(d);
  p.review = { baseline: 2, original: 2 };
  p.features[2].parentId = "right";
  await seed(d);
  const init = await read();
  await page.goto(url + "/?" + new URLSearchParams({ group, project: p.id }));
  await page.getByRole("button", { name: "项目复盘", exact: true }).click();
  const area = page.locator(".rvFeatureChanges");
  await area.getByText("按顶层特性汇总人力", { exact: true }).click();
  await area.locator("details.rvOverhead .rvFeatureGrid").last().waitFor();
  const text = await area.innerText();
  console.log(text);
  assert.deepEqual(await read(), init);
  assert.match(text, /所属特性变化/);
  assert.match(text, /联调/);
});
