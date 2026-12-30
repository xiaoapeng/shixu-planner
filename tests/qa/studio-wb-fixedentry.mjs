import { studio } from "./studio-wb-fixture.mjs";
import assert from "node:assert/strict";
await studio(
  (p, data) => {
    data.calendar = { "2027-01-06": false, "2027-01-09": true };
    Object.assign(p.rootTasks[1], {
      owner: "p2",
      start: "2027-01-09",
      days: 0.92,
      rate: 0.92,
    });
  },
  async ({ read, btn, dialog, row }) => {
    const initial = await read();
    await row("a").locator(".studioPick").click();
    await btn("设为固定投入").click();
    await dialog.getByLabel("固定投入负责人").selectOption("p2");
    const from = dialog.getByLabel("固定开始日期"),
      end = dialog.getByLabel("固定结束日期"),
      amount = dialog.getByLabel("每工作日投入（人日）"),
      apply = btn("应用固定投入");
    await from.fill("2027-01-04");
    await end.fill("2027-01-09");
    for (const invalid of ["", "0", "-0.1", "1.01", "0.001", "0,0,1", "1e-1"]) {
      await amount.fill(invalid);
      await amount.press("Enter");
      assert.ok(await apply.isDisabled());
      assert.equal((await read()).revision, initial.revision);
    }
    for (const [input, normalized] of [
      [".05", "0.05"],
      ["0。02", "0.02"],
      ["0．03", "0.03"],
      ["0,04", "0.04"],
      ["0，13", "0.13"],
    ]) {
      await amount.fill(input);
      await amount.blur();
      assert.equal(await amount.inputValue(), normalized);
      assert.ok(await apply.isEnabled());
    }
    await from.fill("2027-01-06");
    await end.fill("2027-01-06");
    assert.ok(await apply.isDisabled());
    await from.fill("2027-01-04");
    await end.fill("2027-01-09");
    const message = await dialog.locator(".studioForm").innerText();
    console.log(message);
    assert.match(message, /5 个工作日 × 0.13 = 0.65/);
    assert.match(message, /2027-01-09 超出 0.05/);
    await apply.click();
    await btn("撤销").click();
    assert.ok(await btn("预览更改").isDisabled());
    await btn("重做").click();
    await btn("预览更改").click();
    await btn("确认保存").click();
    await dialog.waitFor({ state: "hidden" });
    const final = await read();
    assert.equal(final.revision, initial.revision + 1);
    const p = final.data.projects[0];
    assert.equal(p.rootTasks[0].days, 0.65);
    assert.deepEqual(p.studio.fixed, [
      { id: "a", from: "2027-01-04", to: "2027-01-09", rate: 0.13 },
    ]);
  },
);
