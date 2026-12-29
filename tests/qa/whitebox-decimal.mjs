import assert from "node:assert/strict";
import { withRepairEditor } from "./repair-editor.mjs";
await withRepairEditor(async ({ field, save }) => {
  await field.selectText();
  for (const key of [".", "5", "Tab"]) {
    await field.press(key);
    console.log(key, await field.inputValue());
  }
  const job = (await save()).find((t) => t.name === "小数核对");
  console.log(job.days, job.delivery.repair);

  assert.equal(job.days, 10);
  assert.equal(job.delivery.repair, 0.5);
});
