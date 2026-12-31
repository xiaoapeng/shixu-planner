import { splitEffort } from "../../src/domain/treeActions.ts";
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
        name: "旧联调",
        owner: d.people[0].id,
        days: 3,
        rate: 1,
        start: "2027-01-04",
      },
    ],
  });
  await seed(d);
  p.review = { baseline: 2, original: 2 };
  d.people[1].name = "新负责人";
  const branch = splitEffort(p, "a", ["c", "e"], 1, {});
  branch.tasks[0].name = "前段核对";
  Object.assign(branch.tasks[1], {
    owner: d.people[1].id,
    name: "新联调",
    start: "2027-02-01",
    days: 2,
  });
  await seed(d);
  const init = await read();
  await page.goto(url + "/?" + new URLSearchParams({ group, project: p.id }));
  await page.getByRole("button", { name: "项目复盘", exact: true }).click();
  const area = page.locator(".rvPeople");
  const detail = area.locator("details.rvPeopleDetail");
  if (!(await detail.evaluate((x) => x.open)))
    await detail.locator(":scope > summary").click();
  const labels = [];
  for (const month of ["2027-01", "2027-02"]) {
    await area.getByRole("button", { name: new RegExp(month) }).click();
    const row = area.locator("details.rvPerson").first();
    if (!(await row.evaluate((x) => x.open)))
      await row.locator("summary").first().click();
    const text = await row.innerText();
    console.log(month, text);
    labels.push(text);
  }
  assert.deepEqual(await read(), init);
  assert.match(labels[0], /前段核对/);
  assert.doesNotMatch(labels[0], /新联调/);
  assert.match(labels[1], /新联调/);
  assert.doesNotMatch(labels[1], /前段核对/);
});
