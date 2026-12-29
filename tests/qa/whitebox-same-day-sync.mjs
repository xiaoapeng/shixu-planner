import { withGroup } from "./whitebox-group.mjs";
import { sample } from "../../src/domain/sample.ts";
import assert from "node:assert/strict";
await withGroup(async ({ page, seed, read, url, group }) => {
  const data = sample(),
    p = data.projects[0];
  data.projects = [p];
  p.features = [];
  p.rootTasks = [
    {
      id: "a",
      name: "日历核对",
      start: "2027-01-04",
      days: 3,
      owner: "p0",
      rate: 1,
    },
  ];
  data.calendar = {};
  await seed(data);
  await page.goto(
    url + "/?" + new URLSearchParams({ group, project: "alpha", view: "tree" }),
  );
  await page.locator('[data-tree-id="a"] .childName').click();
  const dialog = page.getByRole("dialog");
  const field = dialog.getByLabel("2027-01-04 精确投入");
  await field.fill("0.123");
  await field.blur();
  assert.equal(await field.evaluate((e) => e.checkValidity()), false);
  await dialog.locator('input[maxlength="80"]').first().fill("同步说明");
  p.rootTasks[0].profile = [0.75];
  await seed(data);
  await dialog.getByText(/已合并最新计划/).waitFor({ timeout: 18000 });
  const save = dialog.getByRole("button", { name: "保存", exact: true });
  assert.equal(await save.isEnabled(), false, "未处理无效输入前不应允许保存");
  const warning = dialog.getByRole("alert").filter({ hasText: "0.123" });
  assert.match(await warning.innerText(), /2027-01-04/);
  await warning.getByRole("button", { name: "撤销本次投入输入" }).click();
  assert.equal(await field.inputValue(), "0.75");
  await save.click();
  await dialog.waitFor({ state: "hidden" });
  const job = (await read()).data.projects[0].rootTasks[0];
  assert.equal(job.name, "同步说明");
  assert.deepEqual(job.profile, [0.75]);
});
