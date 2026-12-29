import { withGroup } from "./whitebox-group.mjs";
import assert from "node:assert/strict";
import { sample } from "../../src/domain/sample.ts";
await withGroup(async ({ page, url, group, seed, errors }) => {
  const data = sample();
  for (const person of data.people.slice(0, 2)) {
    person.name = "同名工程师";
    person.role = "开发";
  }
  await seed(data);
  const btn = (name) => page.getByRole("button", { name, exact: true });
  await page.goto(
    url +
      "/?" +
      new URLSearchParams({ group, project: "alpha", view: "effort" }),
  );
  await btn("月度波形").click();
  await btn("按成员").click();
  const labels = await page
    .locator(".waveDetails > div > span")
    .filter({ hasText: "同名工程师" })
    .allTextContents();
  await btn("公共投入").click();
  await btn("添加公共投入").click();
  const options = await page
    .getByRole("dialog")
    .getByLabel("负责人")
    .locator("option")
    .filter({ hasText: "同名工程师" })
    .allTextContents();
  assert.deepEqual(errors, []);
  for (const [view, rows] of [
    ["月度波形", labels],
    ["公共投入", options],
  ]) {
    console.log(view, rows);
    assert.equal(rows.length, 2);
    if (new Set(rows).size !== 2) process.exitCode = 1;
  }
  // A finish constraint can leave free capacity before the only valid final day.
  const fresh = sample();
  const project = fresh.projects[0];
  const person = fresh.people[0];
  fresh.projects = [project];
  fresh.people = [person];
  person.windows = [{ from: "2027-01-07", to: "2027-01-07", rate: 0 }];
  const feature = project.features[0];
  project.features = [feature];
  const base = { days: 1, rate: 1, start: "", owner: "" };
  feature.tasks = [
    {
      ...base,
      id: "follow",
      name: "跟进",
      days: 2,
      predecessors: [{ id: "gate", type: "FF", lag: 0 }],
    },
    { ...base, id: "gate", name: "前置", start: "2027-01-07" },
  ];
  await seed(fresh);
  await page.goto(
    url + "/?" + new URLSearchParams({ group, project: "alpha", view: "tree" }),
  );
  await page.locator('[data-tree-id="follow"] .childName').click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "自动排期", exact: true }).click();
  await dialog.getByLabel("最早开始日期").fill("2027-01-04");
  await dialog.getByLabel("目标交期").fill("2027-01-07");
  const detail = await dialog.locator(".staffRow").innerText();
  console.log(detail);
  assert.match(detail, /空闲 3 人日/);
  assert.doesNotMatch(detail, /均无可用人力/);
  assert.deepEqual(errors, []);
});
