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
  await seed(d);
  p.review = { baseline: 2, original: 2 };
  d.people[0].name = "新负责人";
  Object.assign(p.rootTasks[0], { start: "2027-02-01", days: 2 });
  await seed(d);
  const init = await read();
  await page.goto(url + "/?" + new URLSearchParams({ group, project: p.id }));
  await page.getByRole("button", { name: "项目复盘", exact: true }).click();
  const area = page.locator(".rvPeople");
  const detail = area.locator("details.rvPeopleDetail");
  if (!(await detail.evaluate((x) => x.open)))
    await detail.locator(":scope > summary").click();
  const search = area.locator("input[type=search]"),
    rows = area.locator("details.rvPerson summary");
  const result = [];
  for (const month of ["", "2027-01", "2027-02"]) {
    if (month)
      await area.getByRole("button", { name: new RegExp(month) }).click();
    await search.fill("");
    const label = await rows.allInnerTexts();
    const hits = [];
    for (const q of ["原负责人", "新负责人", d.people[0].id]) {
      await search.fill(q);
      hits.push(await rows.count());
    }
    console.log({ month, label, hits });
    result.push(hits);
  }
  assert.deepEqual(await read(), init);
  assert.deepEqual(result, Array(3).fill([1, 1, 1]));
});
