import assert from "node:assert/strict";
import { withRepairEditor } from "./repair-editor.mjs";

for (const split of [false, true]) {
  await withRepairEditor(async ({ btn, dialog, save }) => {
    if (split) await btn("分别估算", dialog).click();
    const input = dialog.getByLabel(
      split ? "开发投入（人日）" : "总工作量（人日）",
    );
    await input.fill("8.123");
    assert.equal(await input.evaluate((el) => el.checkValidity()), false);
    await btn(split ? "按总量分配" : "分别估算", dialog).click();
    assert.ok(await input.isEditable());
    assert.equal(await input.inputValue(), "8.123");
    await input.fill("8.12");
    await btn(split ? "按总量分配" : "分别估算", dialog).click();
    const job = (await save()).find((t) => t.name === "小数核对");
    assert.equal(job.days, split ? 10.12 : 8.12);
    console.log(split ? "按总量分配" : "分别估算", job.days);
  });
}
