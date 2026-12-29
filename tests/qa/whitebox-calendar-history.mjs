import { withGroup } from "./whitebox-group.mjs";
import { sample } from "../../src/domain/sample.ts";
import assert from "node:assert/strict";
for (const discard of [false, true])
  await withGroup(async ({ page, seed, url, group, read }) => {
    await seed(sample());
    const before = await read();
    await page.goto(
      url +
        "/?" +
        new URLSearchParams({ group, project: "alpha", view: "calendar" }),
    );
    const btn = (name) => page.getByRole("button", { name, exact: true });
    await btn("人力管理").click();
    await page.waitForURL(/view=workload/);
    await btn("工作日历").click();
    await page.waitForURL(/view=calendar/);
    const first = page.locator('.month button[title^="2027-01-05"]');
    const original = await first.getAttribute("title");
    await first.click();
    await btn("应用更改").waitFor();
    await page.evaluate(() => history.go(-2));
    await btn(discard ? "放弃修改" : "继续编辑").click();
    await page.getByRole("alertdialog").waitFor({ state: "hidden" });
    await page.evaluate(
      () =>
        new Promise((r) =>
          requestAnimationFrame(() => requestAnimationFrame(() => r())),
        ),
    );
    const actual = await first.getAttribute("title");
    const dirty = await page.locator(".calendarPanel[data-draft]").count();
    const canApply = await btn("应用更改").isVisible();
    console.log({ discard, actual, original, dirty, canApply });
    assert.equal((await read()).revision, before.revision);
    assert.equal(actual === original, discard);
    assert.equal(dirty, Number(!discard));
    assert.equal(canApply, !discard);
  });
