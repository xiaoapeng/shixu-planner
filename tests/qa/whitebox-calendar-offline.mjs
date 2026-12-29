import { withGroup } from "./whitebox-group.mjs";
import { sample } from "../../src/domain/sample.ts";
import assert from "node:assert/strict";
for (const action of (
  process.env.WB_CAL_CASES ||
  "仅丢响应 未再操作 改回原值 继续编辑 撤销 修改项目后继续 另一端改日历"
).split(" "))
  await withGroup(async ({ page, seed, url, group, read }) => {
    const concurrent = ["修改项目后继续", "另一端改日历"].includes(action);
    const data = sample();
    data.calendar = {};
    await seed(data);
    const base = await read();
    await page.goto(
      url +
        "/?" +
        new URLSearchParams({ group, project: "alpha", view: "calendar" }),
    );
    const day = (n) =>
      page.locator('.month button[title^="2027-01-0' + n + '"]');
    const apply = page.getByRole("button", { name: "应用更改", exact: true });
    const gate = Promise.withResolvers(),
      blocked = Promise.withResolvers();
    let once = true,
      lost = false,
      writes = 0;
    await day(5).click();
    await page.route("**/api/plan", async (route) => {
      const op = route.request().postDataJSON()?.op;
      if (op === "save") writes++;
      if (!once && !lost && op === "read" && action !== "仅丢响应") {
        lost = true;
        return route.abort();
      }
      if (lost && ["read", "poll"].includes(op)) {
        blocked.resolve();
        await gate.promise;
      }
      if (!once || op !== "save") return route.continue();
      once = false;
      const res = await route.fetch();
      assert.equal(res.status(), 200);
      return route.abort();
    });
    await apply.click();
    if (action !== "仅丢响应") {
      const synced = page.waitForResponse(
        async (r) =>
          r.url().endsWith("/api/plan") &&
          r.request().postDataJSON()?.op === "poll" &&
          (await r.json()).revision === base.revision + 1 + Number(concurrent),
        { timeout: 19000 },
      );
      try {
        await blocked.promise;
        if (action === "改回原值") await day(5).click();
        if (action === "撤销")
          await page
            .getByRole("button", { name: "撤销上一步", exact: true })
            .click();
        if (action === "继续编辑" || concurrent) await day(7).click();
        if (concurrent) {
          const next = (await read()).data;
          next.projects[0].name = "另一端改名";
          if (action === "另一端改日历") next.calendar["2027-01-06"] = false;
          await seed(next);
        }
      } finally {
        gate.resolve();
      }
      await synced;
      await page.waitForTimeout(400);
    } else await apply.waitFor({ state: "hidden" });
    const dirty = await apply.isVisible();
    const title = await day(5).getAttribute("title");
    console.log(action, dirty, title, await day(7).getAttribute("title"));
    assert.equal(writes, 1);
    assert.equal(
      (await read()).revision,
      base.revision + 1 + Number(concurrent),
    );
    if (concurrent) {
      assert.ok(dirty);
      assert.match(await day(7).getAttribute("title"), /休息日/);
      await apply.click();
      await page.waitForTimeout(400);
      const current = await read();
      console.log(
        action,
        current.revision,
        current.data.calendar,
        await page.locator(".calendarActions .error").allTextContents(),
      );
      assert.equal(current.data.projects[0].name, "另一端改名");
      if (action === "另一端改日历")
        assert.equal(current.data.calendar["2027-01-06"], false);
      return;
    }
    if (action === "改回原值" || action === "继续编辑" || action === "撤销") {
      if (!dirty) {
        process.exitCode = 1;
        return;
      }
      await apply.click();
      await page.waitForTimeout(400);
      const after = await read();
      console.log(
        "二次提交",
        after.revision,
        after.data.calendar,
        await page.locator(".calendarActions .error").allTextContents(),
      );
      if (after.revision !== base.revision + 2) process.exitCode = 1;
      else if (action === "继续编辑")
        assert.deepEqual(after.data.calendar, {
          "2027-01-05": false,
          "2027-01-07": false,
        });
      else assert.notEqual(after.data.calendar["2027-01-05"], false);
    } else if (dirty) process.exitCode = 1;
  });
