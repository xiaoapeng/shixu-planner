import assert from "node:assert/strict";
import { withGroup } from "../qa/whitebox-group.mjs";
import { sample } from "../../src/domain/sample.ts";

await withGroup(async ({ page, seed, read, url, group }) => {
  const data = sample();
  const [project] = data.projects;
  data.projects = [project];
  data.calendar = {};
  const tasks = Array.from({ length: 81 }, (_, i) => ({
    id: "joint-" + i,
    name: "联调 " + i,
    owner: data.people[0].id,
    days: 0.01,
    rate: 0.01,
    start: i < 40 ? "2027-01-04" : "2027-02-01",
  }));
  Object.assign(project, {
    from: "2027-01-01",
    to: "2027-02-28",
    marks: [],
    phases: [],
    features: [],
    rootTasks: tasks,
  });
  await seed(data);
  project.review = { baseline: 2, original: 2 };
  for (const task of tasks) task.owner = data.people[1].id;
  tasks[80].name = "末项验收";
  await seed(data);
  const initial = await read();
  for (const width of [1280, 320]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto(
      url + "/?" + new URLSearchParams({ group, project: project.id }),
    );
    await page.getByRole("button", { name: "项目复盘", exact: true }).click();
    const area = page.locator(".rvPeople");
    await area.locator(".rvPeopleDetail > summary").click();
    const people = area.locator("details.rvPerson");
    await people.nth(1).waitFor();
    const rows = people.locator(".rvWorkList > div");
    assert.equal(await rows.count(), 0);
    const person = people.filter({ hasText: data.people[1].name });
    const summary = person.locator("summary");
    const total = await summary.innerText();
    await summary.press("Enter");
    await rows.nth(39).waitFor();
    assert.equal(await rows.count(), 40);
    await person.getByRole("combobox").selectOption("3");
    await person.getByText(/末项验收/).waitFor();
    assert.equal(await rows.count(), 1);
    assert.equal(await summary.innerText(), total);
    assert.ok(
      await area.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    );
    const field = person.getByRole("searchbox");
    await field.fill("joint-41");
    await person.getByText(/联调 41/).waitFor();
    assert.equal(await rows.count(), 1);
    await field.fill("联调 80");
    await person.getByText(/没有匹配/).waitFor();
    await field.press("Escape");
    await rows.nth(39).waitFor();
    await summary.click();
    await rows.first().waitFor({ state: "detached" });
    await area.getByRole("button", { name: /2027-01/ }).click();
    await summary.click();
    await rows.nth(39).waitFor();
    assert.equal(await person.getByRole("searchbox").count(), 0);
    assert.equal(await rows.count(), 40);
    assert.doesNotMatch(await person.innerText(), /末项验收/);
    assert.deepEqual(await read(), initial);
    console.log(width, "成员明细按需显示、翻页、搜索、切换月份与只读核对通过");
  }
});
