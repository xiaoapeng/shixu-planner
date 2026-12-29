import { withRepairEditor } from "./repair-editor.mjs";
import assert from "node:assert/strict";
await withRepairEditor(async ({ field, dialog, save }) => {
  await field.selectText();
  await field.pressSequentially("0.123");
  assert.equal(await field.evaluate((e) => e.checkValidity()), false);
  const quick = dialog
    .locator(".dualQuick")
    .getByRole("button", { name: "30%", exact: true });
  await quick.click();
  const pressed = await quick.getAttribute("aria-pressed");
  console.log(
    pressed,
    await field.inputValue(),
    await dialog.locator(".dualBudget").innerText(),
  );
  if (pressed === "false") {
    assert.equal(await field.inputValue(), "0.123");
    return;
  }
  assert.equal(
    await field.inputValue(),
    "3",
    "修复预留快捷百分比与正在显示的输入值应一致",
  );
  await dialog.getByRole("button", { name: "撤销草稿修改" }).click();
  assert.equal(await field.inputValue(), "0.123");
  assert.equal(await field.evaluate((e) => e.checkValidity()), false);
  await dialog.getByRole("button", { name: "重做草稿修改" }).click();
  assert.equal(await field.inputValue(), "3");
  const task = (await save()).find((t) => t.name === "小数核对");
  assert.equal(task.delivery.repair, 3);
});
