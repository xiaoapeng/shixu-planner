import { withGroup } from "./whitebox-group.mjs";
import { sample } from "../../src/domain/sample.ts";
import assert from "node:assert/strict";
await withGroup(async ({ group, seed, api, read, page, url }) => {
  const data = sample(),
    p = data.projects[0];
  data.projects = [p];
  p.features = [];
  const base = {
    id: "a",
    name: "接口联调",
    owner: "p0",
    rate: 1,
    days: 3,
    start: "2027-01-04",
  };
  p.rootTasks = [
    {
      ...base,
      delivery: { strategy: "parallel", repair: 2, testDays: 2, unit: "work" },
    },
    { ...base, id: "b", name: "对照项", start: "2027-01-11" },
  ];
  await seed(data);
  const s = await read();
  await api("bind", {
    group,
    revision: s.revision,
    person: "p0",
    account: s.me.id,
  });
  await page.goto(
    url + "/?" + new URLSearchParams({ group, project: p.id, view: "mine" }),
  );
  await page.getByRole("button", { name: "全部", exact: true }).click();
  const row = page.locator(".mineEntry").filter({ hasText: "接口联调" });
  await row.filter({ hasText: "开发准出 2027-01-04" }).waitFor();
  console.log(await row.innerText());
  p.rootTasks[0].delivery.repair = 1;
  p.rootTasks[0].delivery.testDays = 1;
  p.rootTasks[1].days = 2;
  await seed(data);
  await row
    .filter({ hasText: "开发准出 2027-01-05" })
    .waitFor({ timeout: 20000 });
  const updates = page.locator(".executionUpdates li");
  await page.locator(".executionUpdates summary").click();
  const lines = await updates.allTextContents();
  console.log(await row.innerText(), lines);
  assert.ok(lines.some((x) => x.includes("对照项")));
  assert.ok(lines.some((x) => x.includes("接口联调")));
});
