import assert from "node:assert/strict";
import { studio } from "../qa/studio-wb-fixture.mjs";

await studio(
  (p) => {
    for (const [i, t] of p.rootTasks.entries())
      Object.assign(t, { start: "2027-01-0" + (4 + i), owner: "p2" });
    p.rootTasks[1].predecessors = [{ id: "a", lag: 0 }];
    p.studio = { order: [..."abcd"], batches: [["a", "b", "c"]], fixed: [] };
  },
  async ({ dialog, page, btn, row, read }) => {
    const name = row("b").locator(".studioName");
    const menu = dialog.getByRole("menu");
    const option = (text) => menu.getByRole("menuitem", { name: text });
    await row("d").locator(".studioRank").click();
    await name.click({ button: "right" });
    await menu.waitFor();
    assert.match(await menu.innerText(), /任务b/);
    assert.match(await menu.innerText(), /整组.*3 项/);
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Escape");
    assert.equal(await menu.count(), 0);
    assert.equal(
      await name.evaluate((el) => el === document.activeElement),
      true,
    );
    assert.equal(await btn("预览更改").isDisabled(), true);
    await name.click({ button: "right" });
    await option("特性详情").click();
    const details = dialog.getByRole("region", { name: "特性详情" });
    assert.match(await details.innerText(), /任务b/);
    assert.match(await details.innerText(), /前置.*任务a/);
    await page.keyboard.press("Escape");
    await row("a").locator(".studioHandle").click({ button: "right" });
    await option("解散").click();
    assert.equal(await dialog.locator(".studioGroup").count(), 0);
    assert.equal(await dialog.locator(".studioSolo").count(), 4);
    await btn("撤销").click();
    await name.press("Shift+F10");
    await option(/仅移出这项/).click();
    assert.equal(await row("b").locator(".studioGroup").count(), 0);
    assert.equal(
      await dialog.getByLabel("批次起点").inputValue(),
      "2027-01-05",
    );
    await btn("撤销").click();
    assert.equal(await dialog.locator(".studioGroup").count(), 1);
    const bar = row("b").locator(".studioBar");
    await bar.click({ button: "right" });
    await option(/仅移出这项/).click();
    await bar.click({ button: "right" });
    await option(/改日期/).click();
    const input = dialog.getByLabel("批次起点");
    assert.ok(await input.evaluate((el) => document.activeElement === el));
    await input.fill("2027-01-08");
    await input.press("Enter");
    assert.equal((await read()).revision, 2);
    await btn("预览更改").click();
    await btn("确认保存").click();
    await dialog.waitFor({ state: "hidden" });
    const latest = await read();
    assert.equal(latest.revision, 3);
    const result = latest.data.projects[0];
    assert.deepEqual(result.studio.batches, []);
    assert.deepEqual(
      result.rootTasks.map((t) => t.start),
      ["2027-01-04", "2027-01-08", "2027-01-06", "2027-01-07"],
    );
    assert.equal(result.rootTasks[1].owner, "p2");
    assert.equal(result.rootTasks[1].predecessors[0].id, "a");
  },
);

await studio(
  (p) => {
    p.rootTasks[0].owner = "p0";
  },
  async ({ row, dialog, btn, read }) => {
    const input = dialog.getByLabel("批次起点");
    await row("a").locator(".studioRank").click();
    await input.fill("2027-01-14");
    await row("a").locator(".studioName").click();
    const details = dialog.getByRole("region", { name: "特性详情" });
    assert.match(
      await details.innerText(),
      /试排日期[\s\S]*2027-01-14[\s\S]*未确认/,
    );
    assert.ok(await btn("预览更改").isDisabled());
    assert.equal((await read()).revision, 2);
  },
);
console.log(
  "右键和键盘菜单、特性详情、未确认日期、移出本组、撤销、独立调整与保存回读通过",
);
