import assert from "node:assert/strict";
import { withRepairEditor } from "./repair-editor.mjs";
await withRepairEditor(async ({ dialog, save, btn }) => {
  await dialog.getByLabel("修复安排").selectOption("custom");
  const input = dialog.getByLabel("当日修复投入");
  const curve = dialog.locator(".repairCurve");
  const first = await input.inputValue();
  await input.fill("0.123");
  assert.equal(await input.evaluate((e) => e.checkValidity()), false);
  await curve.locator(".repairDayBox").nth(1).locator("button").last().click();
  console.log(
    first,
    await input.inputValue(),
    await btn("保存", dialog).isEnabled(),
    await curve.locator(".repairControls strong").innerText(),
  );
  if (
    !(await input.evaluate((e) => e.checkValidity())) ||
    !(await btn("保存", dialog).isEnabled())
  )
    return;
  const job = (await save()).find((t) => t.name === "小数核对");
  console.log(first, job.delivery.profile);
  assert.fail("无效修复投入切换日期后不应直接保存旧曲线");
});
