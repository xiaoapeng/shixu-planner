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
      start: "2026-12-21",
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
  const input = dialog.getByLabel("默认投入 / 日");
  await input.selectText();
  await input.pressSequentially("0.123");
  assert.equal(await dialog.locator("input:invalid").count(), 1);
  const date = dialog.getByLabel("实际完成", { exact: true });
  await date.fill("2026-12-22");
  assert.equal(await date.inputValue(), "");
  assert.equal(await input.inputValue(), "0.123");
  await input.fill("0.75");
  await input.press("Tab");
  const valid = await date.evaluate((x) => ({
    value: x.value,
    valid: x.validity.valid,
    invalid: x.matches(":invalid"),
    form: x.form.checkValidity(),
  }));
  console.log(valid);
  await dialog.getByRole("button", { name: "保存", exact: true }).click();
  await dialog.waitFor({ state: "hidden" });
  const job = (await read()).data.projects[0].rootTasks[0];
  assert.equal(job.rate, 0.75);
  assert.ok(!job.locked && !job.actual && !job.mode);
});
