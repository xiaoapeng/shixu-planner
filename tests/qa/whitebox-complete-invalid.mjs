import { withGroup } from "./whitebox-group.mjs";
import { sample } from "../../src/domain/sample.ts";
import assert from "node:assert/strict";
for (const action of ["今天完成", "实际完成", "锁定排期", "切换模式"])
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
    if (action === "锁定排期" || action === "切换模式")
      await dialog.getByRole("button", { name: "依赖", exact: true }).click();
    const input = dialog.getByLabel("默认投入 / 日");
    await input.selectText();
    await input.pressSequentially("0.123");
    assert.equal(await dialog.locator("input:invalid").count(), 1);
    console.log(action);
    if (action === "实际完成")
      await dialog.getByLabel("实际完成", { exact: true }).fill("2026-12-22");
    if (action === "今天完成")
      await dialog
        .getByRole("button", { name: "今天完成", exact: true })
        .click();
    if (action === "锁定排期") await dialog.getByLabel("锁定排期").click();
    if (action === "切换模式") {
      const mode = dialog.locator(".modeChoice select");
      await mode.selectOption("event");
      if ((await mode.inputValue()) === "event") await mode.selectOption("");
    }
    assert.equal(await input.inputValue(), "0.123");
    assert.ok(await input.isEditable());
    assert.equal(await dialog.locator("input:invalid").count(), 1);
    if (action === "锁定排期")
      assert.equal(await dialog.getByLabel("锁定排期").isChecked(), false);
    await input.fill("0.75");
    await dialog.getByRole("button", { name: "保存", exact: true }).click();
    await dialog.waitFor({ state: "hidden" });
    const job = (await read()).data.projects[0].rootTasks[0];
    assert.equal(job.rate, 0.75);
    assert.ok(!job.locked && !job.actual && !job.mode);
  });
