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
  const n = Number(process.env.STUDIO_REVIEW_ROWS || 3000);
  p.rootTasks = Array.from({ length: n }, (_, i) => ({
    id: "t" + i,
    name: "联调" + i,
    owner: d.people[0].id,
    start: new Date(
      Date.UTC(
        2027,
        0,
        4 + 7 * Math.floor(i / 250) + Math.floor((i % 250) / 50),
      ),
    )
      .toISOString()
      .slice(0, 10),
    days: 0.01,
    rate: 0.01,
  }));
  await seed(d);
  p.review = { baseline: 2, original: 2 };
  d.people[1].name = "新负责人";
  for (const t of p.rootTasks) t.owner = d.people[1].id;
  await seed(d);
  const init = await read();
  await page.goto(url + "/?" + new URLSearchParams({ group, project: p.id }));
  // Limit the role lookup to navigation, not thousands of timeline buttons.
  const tab = page
    .locator(".subnav")
    .getByRole("button", { name: "项目复盘", exact: true });
  await tab.waitFor();
  const entry = Date.now();
  await tab.click();
  const area = page.locator(".rvPeople");
  const detail = area.locator("details.rvPeopleDetail");
  await detail.waitFor();
  const begin = Date.now();
  if (!(await detail.evaluate((x) => x.open)))
    await detail.locator(":scope > summary").click();
  const people = area.locator("details.rvPerson");
  await people.first().waitFor({ timeout: 25000 });
  const elapsed = Date.now() - begin;
  const counts = async () =>
    people.evaluateAll((items) =>
      items.map((el) => [
        el.open,
        el.querySelectorAll(".rvWorkList > div").length,
      ]),
    );
  const folded = await counts();
  await people.first().locator("summary").click({ timeout: 25000 });
  await people
    .first()
    .locator(".rvWorkList > div")
    .first()
    .waitFor({ timeout: 25000 });
  const opened = await counts();
  console.log({ n, entryMs: begin - entry, elapsed, folded, opened });
  assert.deepEqual(await read(), init);
  assert.equal(folded.length, 2);
  assert.deepEqual(folded, [
    [false, 0],
    [false, 0],
  ]);
  assert.deepEqual(opened, [
    [true, Math.min(40, n)],
    [false, 0],
  ]);
});
