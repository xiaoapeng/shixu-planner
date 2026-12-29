import { withGroup } from "./whitebox-group.mjs";
import assert from "node:assert/strict";
import { sample } from "../../src/domain/sample.ts";
for (const description of [false, true])
  await withGroup(async ({ seed, page, url, group }) => {
    await seed(sample());
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(
      url + "/?" + new URLSearchParams({ group, project: "alpha" }),
    );
    await page.getByRole("button", { name: "新建特性", exact: true }).click();
    const dlg = page.getByRole("dialog");
    const btn = (name) => dlg.getByRole("button", { name, exact: true });
    if (description) await btn("特性描述").click();
    await btn("汇总节点").click();
    const field = dlg.locator('input[maxlength="80"]').first();
    await field.fill("验收汇总");
    await field.blur();
    const undo = btn("撤销草稿修改");
    console.log({ description, undo: await undo.isVisible() });
    assert.ok(
      await undo.isVisible(),
      "进入汇总编辑后，执行项曾打开的描述页不能隐藏表单撤销",
    );
    await undo.click();
    assert.equal(await field.inputValue(), "");
  });
