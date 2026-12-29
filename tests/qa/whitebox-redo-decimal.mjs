import { withGroup } from "./whitebox-group.mjs";
import { sample } from "../../src/domain/sample.ts";
import assert from "node:assert/strict";
for (const action of ["默认投入 / 日", "工作量（人日）", "2026-12-21 精确投入"])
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
      url +
        "/?" +
        new URLSearchParams({ group, project: "alpha", view: "tree" }),
    );
    await page.locator('[data-tree-id="a"] .childName').click();
    const dialog = page.getByRole("dialog");
    const input = dialog.getByLabel(action);
    const btn = (name) => dialog.getByRole("button", { name, exact: true });
    await input.selectText();
    await input.pressSequentially("0.123");
    assert.equal(await dialog.locator("input:invalid").count(), 1);
    const undo = btn("撤销草稿修改"),
      redo = btn("重做草稿修改");
    if (await undo.isDisabled()) return;
    await undo.click();
    if (await redo.isDisabled()) return;
    await redo.click();
    console.log(
      action,
      await input.inputValue(),
      await dialog.getByRole("alert").allTextContents(),
    );
    if (
      (await dialog.locator("input:invalid").count()) ||
      (await btn("保存").isDisabled())
    )
      return;
    await btn("保存").click();
    await dialog.waitFor({ state: "hidden" });
    const job = (await read()).data.projects[0].rootTasks[0];
    console.log(job.rate, job.days, job.profile);
    if ([job.rate, job.days, job.profile?.[0]].includes(0.12))
      process.exitCode = 1;
  });
