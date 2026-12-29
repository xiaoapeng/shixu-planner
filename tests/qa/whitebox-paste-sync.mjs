import { withGroup } from "./whitebox-group.mjs";
import { sample } from "../../src/domain/sample.ts";
import assert from "node:assert/strict";
for (const key of (
  process.env.WB_FIELDS || "days repair development locked validLock"
).split(" "))
  for (const accept of [true, false])
    await withGroup(async ({ page, seed, read, url, group }) => {
      const data = sample(),
        p = data.projects[0];
      data.projects = [p];
      p.features = [];
      const job = {
        id: "a",
        name: "日历核对",
        start: "2027-01-04",
        days: 7,
        owner: "p0",
        rate: 1,
      };
      if (["repair", "development"].includes(key))
        job.delivery = {
          repair: 2,
          testDays: 5,
          unit: "work",
          strategy: "after",
        };
      p.rootTasks = [job];
      data.calendar = {};
      await seed(data);
      await page.goto(
        url +
          "/?" +
          new URLSearchParams({ group, project: "alpha", view: "tree" }),
      );
      await page.locator('[data-tree-id="a"] .childName').click();
      const dialog = page.getByRole("dialog");
      if (key === "development")
        await dialog.getByRole("button", { name: "分别估算" }).click();
      const field = dialog.getByLabel(
        {
          days: "工作量",
          repair: "修复预留",
          development: "开发投入",
          locked: "工作量",
          validLock: "工作量",
        }[key] + "（人日）",
        { exact: true },
      );
      await field.selectText();
      const locking = key === "locked" || key === "validLock";
      if (key === "validLock") await field.fill("1.25");
      else if (key === "locked" && !accept)
        await field.pressSequentially("1.234");
      else await page.keyboard.insertText("1.234");
      await field.blur();
      assert.equal(
        await field.evaluate((e) => e.checkValidity()),
        key === "validLock",
      );
      const title = dialog.locator('input[maxlength="80"]').first();
      await title.fill("本端名称");
      if (locking) job.locked = true;
      else if (key === "repair") job.delivery.repair = 1.5;
      else job.days = 8;
      await seed(data);
      await dialog.getByText(/已合并最新计划/).waitFor({ timeout: 18000 });
      await title.fill("本端修改");
      const choice = dialog
        .getByRole("button", {
          name: accept || locking ? /采用最新值/ : /保留我的修改/,
        })
        .first();
      console.log(
        key,
        accept,
        await choice.count(),
        await field.inputValue(),
        await field.isEditable(),
        await dialog
          .getByRole("button", { name: "保存", exact: true })
          .isEnabled(),
      );
      if (locking) {
        const save = dialog.getByRole("button", { name: "保存", exact: true });
        if (await save.isEnabled()) {
          page.on("dialog", async (d) => {
            console.log(d.message());
            await d.accept();
          });
          const reply = page.waitForResponse(
            (r) =>
              r.url().endsWith("/api/plan") &&
              r.request().postDataJSON()?.op === "save",
          );
          await save.click();
          const res = await reply;
          console.log(res.status(), (await res.json()).error);
          process.exitCode = 1;
          return;
        }
        assert.equal(await choice.count(), 1);
        assert.equal(
          await dialog.getByRole("button", { name: /保留我的修改/ }).count(),
          0,
        );
        await choice.click();
        assert.equal(await field.inputValue(), "7");
        await save.click();
        await dialog.waitFor({ state: "hidden" });
        const saved = (await read()).data.projects[0].rootTasks[0];
        assert.deepEqual(
          [saved.locked, saved.name, saved.days],
          [true, "本端修改", 7],
        );
        return;
      }
      assert.equal(await choice.count(), 1);
      await choice.click();
      if (!accept) {
        assert.equal(await field.inputValue(), "1.234");
        await field.fill("1.25");
      }
      await dialog.getByRole("button", { name: "保存", exact: true }).click();
      await dialog.waitFor({ state: "hidden" });
      const saved = (await read()).data.projects[0].rootTasks[0];
      assert.equal(saved.name, "本端修改");
      assert.equal(
        saved.days,
        accept
          ? job.days
          : key === "days"
            ? 1.25
            : key === "development"
              ? 3.25
              : 7,
      );
      if (job.delivery)
        assert.equal(
          saved.delivery.repair,
          accept ? job.delivery.repair : key === "repair" ? 1.25 : 2,
        );
    });
