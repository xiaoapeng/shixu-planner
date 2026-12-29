import assert from "node:assert/strict";
import { withRepairEditor } from "./repair-editor.mjs";
for (const paste of [false, true])
  await withRepairEditor(async ({ dialog, btn, save }) => {
    const input = dialog.getByLabel("2027-01-04 精确投入");
    if (paste) await input.fill("0.123");
    else {
      await input.selectText();
      await input.pressSequentially("0.123");
    }
    console.log(paste, await input.inputValue());
    assert.equal(await input.evaluate((e) => e.checkValidity()), false);
    await dialog.getByRole("button", { name: /查看 2027-01-05/ }).click();
    if ((await input.isVisible()) || !(await btn("保存", dialog).isEnabled()))
      return;
    const job = (await save()).find((t) => t.name === "小数核对");
    console.log("错存", job.profile);
    process.exitCode = 1;
  });
