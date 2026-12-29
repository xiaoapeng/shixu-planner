import { withRepairEditor } from "./repair-editor.mjs";
import assert from "node:assert/strict";
await withRepairEditor(async ({ field, save, dialog }) => {
  await dialog.getByLabel("总工作量（人日）", { exact: true }).fill("20");
  const failures = [];
  for (const separator of [".", ",", "。", "，", "．"]) {
    await field.fill("15");
    await field.press("ArrowLeft");
    assert.equal(await field.evaluate((e) => e.selectionStart), 1);
    await field.pressSequentially(separator);
    const pos = await field.evaluate((e) => [e.value, e.selectionStart]);
    await field.press("2");
    const value = await field.inputValue();
    console.log({ separator, pos, value });
    if (value !== "1.25") failures.push(separator);
  }
  await field.blur();
  const job = (await save()).find((t) => t.name === "小数核对");
  console.log("读回", job.delivery.repair);
  assert.equal(job.delivery.repair, 1.25);
  assert.deepEqual(failures, []);
});
