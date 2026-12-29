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
      days: 7,
      delivery: {
        repair: 2,
        testDays: 5,
        unit: "work",
        strategy: "custom",
        profile: [1, 1],
      },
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
  const dev = dialog.getByLabel("2027-01-04 精确投入");
  const repair = dialog.getByLabel("当日修复投入");
  await dev.selectText();
  await dev.pressSequentially("0.123");
  await dialog.getByRole("button", { name: "增加一天" }).click();
  await repair.fill("0.55");
  await repair.blur();
  await dialog.locator('.repairCurve [role="slider"]').first().click();
  assert.equal(await repair.inputValue(), "1");
  await repair.selectText();
  await repair.pressSequentially("0.456");
  assert.equal(await dialog.locator("input:invalid").count(), 2);
  console.log(await dialog.locator(".repairControls strong").innerText());
  data.calendar["2027-01-04"] = false;
  await seed(data);
  await dialog.getByText(/已合并最新计划/).waitFor({ timeout: 18000 });
  const discard = dialog.getByRole("button", { name: "撤销本次投入输入" });
  const warning = (await dialog.getByRole("alert").allTextContents()).join(" ");
  for (let i = 0; i < 2 && (await discard.count()); i++) {
    console.log(await dialog.getByRole("alert").allTextContents());
    await discard.first().click();
  }
  const next = dialog.getByLabel("2027-01-05 精确投入");
  console.log(
    "无效字段数",
    await dialog.locator("input:invalid").count(),
    "开发",
    await next.inputValue(),
    "修复",
    await repair.inputValue(),
  );
  if (
    (await repair.inputValue()) !== "1" &&
    !(await dialog.locator("input:invalid").count())
  ) {
    await dialog.getByRole("button", { name: "保存", exact: true }).click();
    await dialog.waitFor({ state: "hidden", timeout: 2500 });
    const values = (await read()).data.projects[0].rootTasks[0].delivery
      .profile;
    assert.notEqual(
      values[0],
      0.45,
      "无效输入的前缀被保存为 " + JSON.stringify(values),
    );
  }
  assert.equal(await repair.inputValue(), "1");
  assert.equal(await next.inputValue(), "1");
  assert.match(warning, /0\.123/);
  assert.match(warning, /0\.456/);
  await dialog.locator('.repairCurve [role="slider"]').nth(2).click();
  assert.equal(await repair.inputValue(), "0.55");
  await dialog.locator('.repairCurve [role="slider"]').first().click();
  await repair.fill("0.5");
  await dialog.locator('.repairCurve [role="slider"]').nth(2).click();
  await repair.fill("0.5");
  await dialog.getByRole("button", { name: "保存", exact: true }).click();
  await dialog.waitFor({ state: "hidden", timeout: 2500 });
  assert.deepEqual(
    (await read()).data.projects[0].rootTasks[0].delivery.profile,
    [0.5, 1, 0.5],
  );
});
