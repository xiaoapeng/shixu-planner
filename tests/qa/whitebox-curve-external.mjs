import { withRepairEditor } from "./repair-editor.mjs";
import assert from "node:assert/strict";
for (const action of ["清空日期", "缩短总量", "提高修复预留", "切换修复策略"])
  await withRepairEditor(async ({ dialog, btn, save, field }) => {
    const repair = action === "切换修复策略";
    if (repair) await dialog.getByLabel("修复安排").selectOption("custom");
    else await dialog.getByRole("button", { name: /查看 2027-01-08/ }).click();
    const input = dialog.getByLabel(
      repair ? "当日修复投入" : "2027-01-08 精确投入",
    );
    await input.fill("0.123");
    assert.ok(!(await input.evaluate((e) => e.checkValidity())));
    if (action === "清空日期") await dialog.getByLabel("开始日期").fill("");
    if (action === "缩短总量")
      await dialog.getByLabel("总工作量（人日）").fill("4");
    if (action === "提高修复预留") await field.fill("8");
    if (repair) await dialog.getByLabel("修复安排").selectOption("parallel");
    console.log(
      action,
      await input.isVisible(),
      await dialog.locator("input:invalid").count(),
    );
    if (
      (await dialog.locator("input:invalid").count()) ||
      (await btn("保存", dialog).isDisabled())
    )
      return;
    const job = (await save()).find((t) => t.name === "小数核对");
    console.log(
      "已提交",
      job.start,
      job.days,
      job.delivery.repair,
      job.delivery.strategy,
    );
    process.exitCode = 1;
  });
