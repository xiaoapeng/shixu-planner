import { withGroup } from "./whitebox-group.mjs";
import { sample } from "../../src/domain/sample.ts";
import assert from "node:assert/strict";
const day = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Asia/Shanghai",
}).format(new Date());
for (const step of ["release", "deliver"])
  for (const keep of [false, true])
    await withGroup(async ({ seed, api, page, read, group, url }) => {
      const data = sample(),
        p = data.projects[0];
      data.projects = [p];
      p.features = [];
      const job = {
        id: "a",
        name: "集成",
        days: 7,
        rate: 1,
        owner: "p0",
        start: day,
        delivery: { strategy: "after", repair: 2, testDays: 5, unit: "work" },
      };
      if (step === "deliver") job.delivery.actual = day;
      const key = step === "deliver" ? "freeRepair" : "freeDevelopment";
      p.rootTasks = [job];
      await seed(data);
      await page.goto(
        url +
          "/?" +
          new URLSearchParams({ group, project: p.id, view: "tree" }),
      );
      await page.locator('[data-tree-id="a"] .childName').click();
      const dialog = page.getByRole("dialog");
      await dialog.locator('input[maxlength="80"]').first().fill("本端标题");
      await dialog
        .getByRole("spinbutton", { name: "测试周期", exact: true })
        .fill("6");
      await api("transition", {
        group,
        task: "a",
        revision: (await read()).revision,
        step,
        day,
        releaseUnused: true,
      });
      const before = (await read()).data.projects[0].rootTasks[0];
      assert.equal(before.delivery[key], day);
      await dialog.getByText(/已合并最新计划/).waitFor({ timeout: 18000 });
      const local = dialog.getByRole("button", { name: /保留我的修改/ });
      const latest = dialog.getByRole("button", { name: /采用最新值/ });
      const chooseKeep = keep && (await local.isVisible());
      const preview = await dialog
        .locator(".draftReview textarea")
        .last()
        .inputValue();
      console.log("preview", preview);
      assert.ok(
        preview.includes(
          "已释放 " +
            day +
            " 后的" +
            (step === "deliver" ? "修复" : "开发") +
            "人力",
        ),
      );
      assert.equal(chooseKeep, keep);
      await (chooseKeep ? local : latest).click();
      const save = dialog.getByRole("button", { name: "保存", exact: true });
      assert.ok(await save.isEnabled());
      page.on("dialog", async (d) => {
        console.log(d.message());
        await d.accept();
      });
      const response = page.waitForResponse(
        (r) =>
          r.url().endsWith("/api/plan") &&
          r.request().postDataJSON()?.op === "save",
      );
      await save.click();
      const res = await response;
      console.log(res.status(), (await res.json()).error);
      const out = (await read()).data.projects[0].rootTasks[0];
      console.log(out.name, out.delivery);
      assert.equal(out.name, "本端标题");
      assert.equal(out.delivery[key], day);
      assert.equal(out.delivery.testDays, chooseKeep ? 6 : 5);
      assert.equal(out.delivery.actual, day);
      if (step === "deliver") assert.equal(out.actual, day);
    });
