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
  await field.selectText();
  await field.pressSequentially("0.123");
  assert.equal(await field.evaluate((e) => e.checkValidity()), false);
  data.calendar["2027-01-04"] = false;
  await seed(data);
  await dialog.getByText(/已合并最新计划/).waitFor({ timeout: 18000 });
  const btn = dialog.getByRole("button", { name: "保存", exact: true });
  console.log(
    "原输入",
    await field.isVisible(),
    "无效输入",
    await dialog.locator("input:invalid").count(),
    "可保存",
    await btn.isEnabled(),
  );
  const undo = dialog.getByRole("button", { name: "撤销本次投入输入" });
  if (await undo.isVisible()) {
    assert.match(await dialog.getByRole("alert").first().innerText(), /0\.123/);
    await undo.click();
    const next = dialog.getByLabel("2027-01-05 精确投入");
    assert.equal(await next.inputValue(), "1");
    await next.fill("0.35");
    await btn.click();
    await dialog.waitFor({ state: "hidden" });
    assert.equal((await read()).data.projects[0].rootTasks[0].profile[0], 0.35);
    return;
  }
  await btn.click();
  await dialog.waitFor({ state: "hidden" });
  const result = (await read()).data.projects[0].rootTasks[0];
  console.log(result.start, result.profile);
  assert.notEqual(
    result.profile?.[0],
    0.12,
    "异端调整日历后不应自动存入无效输入的前缀",
  );
});
