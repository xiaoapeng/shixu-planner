import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const failed = [];
const member = process.env.STUDIO_UNFIX_BATCH;
const branch = !!process.env.STUDIO_UNFIX_BRANCH;
const single = !!process.env.STUDIO_UNFIX_SINGLE;
for (const value of ["", "2027-02-16"])
  for (const mode of ["direct", "reload", "remote"])
    await studio(
      (p) => {
        p.from = "2027-01-04";
        p.rootTasks[1].owner = "p0";
        if (member) p.rootTasks[0].owner = "p0";
        p.studio = {
          order: [..."abcd"],
          batches: member ? [["a", "b"]] : single ? [] : [["b"]],
          fixed: [],
        };
      },
      async ({ page, dialog, btn, row, openStudio, read, save, rebase }) => {
        const choose = () =>
          row(member || "b")
            .locator(".studioName")
            .click();
        const field = dialog.getByLabel("批次起点");
        await choose();
        await field.fill(branch ? (value ? "" : "2027-02-16") : value);
        await btn(member ? "管理批次" : "单项操作").click();
        await btn("将本项设为固定投入").click();
        await dialog.getByLabel("固定开始日期").fill("2027-01-29");
        await dialog.getByLabel("固定结束日期").fill("2027-02-03");
        await btn("应用固定投入").click();
        if (branch) {
          await btn("撤销").click();
          await choose();
          assert.equal(await field.inputValue(), value ? "" : "2027-02-16");
          await field.fill(value);
          await btn("重做").click();
        }
        if (mode === "reload") {
          await btn("退出沉浸排期").click();
          await btn("保留并退出").click();
          await dialog.waitFor({ state: "hidden" });
          await page.reload();
          await openStudio();
        }
        if (mode === "remote") {
          const data = (await read()).data;
          data.calendar["2027-01-30"] = true;
          await save(data);
          await rebase();
        }
        await btn("撤销").click();
        await choose();
        const after = await field.inputValue(),
          enabled = await btn("确认落位").isEnabled();
        let saved;
        if (enabled) {
          await btn("确认落位").click();
          await btn("预览更改").click();
          await btn("确认保存").click();
          await dialog.waitFor({ state: "hidden" });
          const latest = await read();
          saved = latest.data.projects[0].rootTasks[member ? 0 : 1].start;
          assert.equal(latest.revision, mode === "remote" ? 4 : 3);
          assert.deepEqual(latest.data.projects[0].studio.fixed, []);
        }
        const result = { member, single, mode, value, after, enabled, saved };
        console.log(JSON.stringify(result));
        if (
          after !== value ||
          enabled !== !!value ||
          (enabled && saved !== value)
        )
          failed.push(result);
      },
    );
assert.deepEqual(failed, []);
