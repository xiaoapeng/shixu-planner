import assert from "node:assert/strict";
import { withRepairEditor } from "./repair-editor.mjs";

for (const paste of [true, false]) {
  await withRepairEditor(async ({ field, btn, dialog, save }) => {
    if (paste) await field.fill("0.123");
    else {
      await field.selectText();
      await field.pressSequentially("0.123");
    }
    assert.equal(await field.evaluate((el) => el.checkValidity()), false);
    await btn("依赖", dialog).click();
    assert.ok(await field.isEditable());
    assert.equal(await field.inputValue(), "0.123");
    await field.fill("0.12");
    await btn("依赖", dialog).click();
    assert.equal(
      await btn("依赖", dialog).getAttribute("aria-pressed"),
      "true",
    );
    const job = (await save()).find((t) => t.name === "小数核对");
    assert.equal(job.delivery.repair, 0.12);
    console.log(paste ? "整体替换" : "逐键输入", job.delivery.repair);
  });
}
