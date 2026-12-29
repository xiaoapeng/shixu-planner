import { withGroup } from "./whitebox-group.mjs";
import { sample } from "../../src/domain/sample.ts";
import assert from "node:assert/strict";
for (const cycle of ["直接", "同年", "跨年", "重做", "跨年重做", "再次撤销"])
  await withGroup(async ({ page, url, group, seed, read }) => {
    const data = sample();
    data.calendar = {};
    await seed(data);
    await page.goto(
      url +
        "/?" +
        new URLSearchParams({ group, project: "alpha", view: "calendar" }),
    );
    const button = (name) => page.getByRole("button", { name, exact: true });
    const day = (n) =>
      page.locator('.month button[title^="2027-01-0' + n + '"]');
    await day(5).click();
    await button("应用更改").waitFor();
    const updated = page.waitForResponse(
      async (r) =>
        r.url().endsWith("/api/plan") &&
        r.request().postDataJSON()?.op === "poll" &&
        (await r.text()).includes('2027-01-06":false'),
      { timeout: 18000 },
    );
    data.calendar["2027-01-06"] = false;
    await seed(data);
    await updated;
    await page.waitForTimeout(300);
    const base = await read();
    if (cycle !== "直接") {
      await day(5).click();
      await page.getByText("与已保存日历一致").waitFor({ state: "attached" });
      assert.match(await day(6).getAttribute("title"), /休息日/);
      if (cycle.startsWith("跨年")) {
        await button("下一年").click();
        await page.locator('.month button[title^="2028-01-07"]').click();
      } else await day(7).click();
      for (let i = 0; i < 2; i++) {
        assert.ok(await button("撤销上一步").isEnabled());
        await button("撤销上一步").click();
      }
    }
    const redo = cycle.endsWith("重做");
    if (redo || cycle === "再次撤销") {
      for (let i = 0; i < 2; i++) await button("重做上一步").click();
      if (!redo) for (let i = 0; i < 2; i++) await button("撤销上一步").click();
    }
    const displayedYear = cycle === "跨年重做" ? 2028 : 2027;
    await page
      .locator('.month button[title^="' + displayedYear + '-01-07"]')
      .waitFor();
    assert.ok(await button("应用更改").isVisible());
    console.log(
      "before",
      cycle,
      displayedYear,
      await page
        .locator('.month button[title^="' + displayedYear + '-01-06"]')
        .getAttribute("title"),
    );
    await button("应用更改").click();
    await page.waitForFunction(
      () =>
        document.querySelector(".calendarActions .error") ||
        !document.querySelector(".calendarActions"),
    );
    const after = await read();
    console.log(
      "after",
      cycle,
      after.revision,
      after.data.calendar,
      await page.locator(".calendarActions .error").allTextContents(),
    );
    assert.equal(after.data.calendar["2027-01-06"], false);
    if (!redo) {
      assert.deepEqual(after.data.calendar, base.data.calendar);
      assert.equal(after.revision, base.revision);
    }
    if (redo) {
      assert.equal(after.revision, base.revision + 1);
      assert.equal(after.data.calendar[displayedYear + "-01-07"], false);
    }
  });
