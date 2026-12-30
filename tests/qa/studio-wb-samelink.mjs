import { studio } from "./studio-wb-fixture.mjs";
import assert from "node:assert/strict";
await studio(
  () => {},
  async ({ row, save, read, rebase, btn, dialog, page }) => {
    await row("c").locator(".studioPick").click();
    await btn("设为固定投入").click();
    await dialog.getByLabel("固定投入负责人").selectOption("p2");
    await dialog.getByLabel("固定开始日期").fill("2027-01-04");
    await dialog.getByLabel("固定结束日期").fill("2027-01-05");
    await dialog.getByLabel("每工作日投入（人日）").fill("0.2");
    await btn("应用固定投入").click();
    await btn("连依赖").click();
    for (const id of ["a", "b"]) await row(id).locator(".studioName").click();
    await btn("依赖 1").waitFor();
    const latest = await read();
    latest.data.projects[0].rootTasks[1].predecessors = [{ id: "a", lag: 0 }];
    await save(latest.data);
    await rebase();
    console.log((await dialog.innerText()).slice(-230));
    if (await btn("重算并核对").isVisible())
      await page.keyboard.press("Escape");
    console.log(
      "撤销",
      await btn("撤销").isEnabled(),
      "预览",
      await btn("预览更改").isEnabled(),
    );
    assert.ok(await btn("预览更改").isEnabled());
    await btn("预览更改").click();
    await btn("确认保存").click();
    await btn("确认保存").waitFor({ state: "hidden" });
    const p = (await read()).data.projects[0];
    assert.equal(p.studio.fixed[0].id, "c");
    assert.equal(p.rootTasks[1].predecessors.length, 1);
  },
);
