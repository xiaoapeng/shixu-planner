import { withGroup } from "./whitebox-group.mjs";
import { sample } from "../../src/domain/sample.ts";
import assert from "node:assert/strict";
for (const paste of [false, true])
  for (const accept of [true, false])
    await withGroup(async ({ page, seed, read, url, group }) => {
      const data = sample(),
        p = data.projects[0];
      data.projects = [p];
      p.features = [];
      p.rootTasks = [
        {
          id: "a",
          name: "日历核对",
          start: "2027-01-04",
          days: 3,
          owner: "p0",
          rate: 1,
        },
      ];
      data.calendar = {};
      await seed(data);
      await page.goto(
        url +
          "/?" +
          new URLSearchParams({ group, project: "alpha", view: "tree" }),
      );
      await page.locator('[data-tree-id="a"] .childName').click();
      const dialog = page.getByRole("dialog");
      const field = dialog.getByRole("spinbutton", { name: "默认投入 / 日" });
      await field.selectText();
      if (paste) await page.keyboard.insertText("0.123");
      else await field.pressSequentially("0.123");
      await field.blur();
      assert.equal(await field.evaluate((e) => e.checkValidity()), false);
      await dialog.locator('input[maxlength="80"]').first().fill("同步说明");
      p.rootTasks[0].rate = 0.75;
      await seed(data);
      await dialog.getByText(/已合并最新计划/).waitFor({ timeout: 18000 });

      const choose = dialog
        .getByRole("button", { name: accept ? /采用最新值/ : /保留我的修改/ })
        .first();
      console.log(
        paste,
        accept,
        await choose.count(),
        await field.inputValue(),
      );
      if (!(await choose.count())) {
        await field.fill("0.35");
        if (await choose.count()) {
          await choose.click();
        } else {
          await dialog
            .getByRole("button", { name: "保存", exact: true })
            .click();
          await dialog.waitFor({ state: "hidden" });
          console.log(
            "缺少核对，写入",
            (await read()).data.projects[0].rootTasks[0].rate,
          );
          process.exitCode = 1;
          return;
        }
      } else await choose.click();
      console.log(
        "resolve",
        await field.inputValue(),
        await dialog.locator("input:invalid").count(),
      );
      if (accept)
        assert.equal(
          await field.inputValue(),
          "0.75",
          "采用最新值后应显示远端值",
        );
      if (!accept) {
        assert.ok(["0.123", "0.35"].includes(await field.inputValue()));
        await field.fill("0.35");
      }
      await dialog.getByRole("button", { name: "保存", exact: true }).click();
      await dialog.waitFor({ state: "hidden" });
      const saved = (await read()).data.projects[0].rootTasks[0];
      assert.equal(saved.name, "同步说明");
      assert.equal(saved.rate, accept ? 0.75 : 0.35);
    });
