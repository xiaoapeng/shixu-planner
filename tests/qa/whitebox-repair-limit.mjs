import { withRepairEditor } from "./repair-editor.mjs";
import assert from "node:assert/strict";
const scenarios = [
  // field, old invalid input, change to other field, expected total and repair
  ["total", "11", "15", 15, 11],
  ["undo", "11", "15", 15, 11],
  ["precision", "11.001", "15", 15, 11],
  ["development", "2999", "0.5", 2999.5, 0.5],
  ["repair", "2993", "5", 2998, 2993],
];
const failures = [];
const separator = process.env.WB_SEPARATOR;
async function enter(input, text) {
  if (!separator) return input.fill(text);
  await input.focus();
  await input.selectText();
  let prefix = "";
  for (const character of text) {
    await input.pressSequentially(character === "." ? separator : character);
    prefix += character;
    assert.equal(await input.inputValue(), prefix);
  }
}
for (const [kind, text, newLimit, days, repair] of scenarios) {
  try {
    await withRepairEditor(async ({ field, btn, dialog, save }) => {
      const total = dialog.getByLabel("总工作量（人日）", { exact: true });
      const split = ["development", "repair"].includes(kind);
      if (split) {
        await dialog.getByLabel("开始日期").fill("");
        await btn("分别估算", dialog).click();
      }
      const dev = dialog.getByLabel("开发投入（人日）", { exact: true });
      const invalid = kind === "development" ? dev : field,
        other = kind === "development" ? field : split ? dev : total;
      const valid = () => invalid.evaluate((e) => e.validity.valid);
      await enter(invalid, text);
      await invalid.blur();
      assert.equal(await valid(), false);
      await enter(other, newLimit);
      await other.blur();
      console.log(
        kind,
        await invalid.evaluate((e) => [
          e.value,
          e.getAttribute("aria-valuemax"),
          e.validationMessage,
          e.validity.valid,
        ]),
      );
      assert.equal(await invalid.inputValue(), text);
      if (kind === "precision") {
        assert.equal(await valid(), false);
        await enter(field, "11");
        await field.blur();
      }
      if (kind === "undo") {
        await btn("撤销草稿修改", dialog).click();
        assert.equal(await total.inputValue(), "10");
        assert.equal(await field.inputValue(), "11");
        assert.equal(await valid(), false);
        await btn("重做草稿修改", dialog).click();
      }
      assert.equal(await valid(), true);
      assert.equal(await total.inputValue(), String(days));
      assert.equal(await field.inputValue(), String(repair));
      const job = (await save()).find((t) => t.name === "小数核对");
      assert.equal(job.days, days);
      assert.equal(job.delivery.repair, repair);
    });
  } catch (e) {
    console.error(kind, e.message);
    failures.push(kind);
  }
}
assert.deepEqual(failures, []);
