import { withGroup } from "./whitebox-group.mjs";
import assert from "node:assert/strict";
import { sample } from "../../src/domain/sample.ts";
for (const baseline of [true, false])
  await withGroup(async ({ page, seed, read, group, url }) => {
    const data = sample();
    await seed(data);
    const old = String((await read()).revision);
    data.projects[0].name += " 改版";
    await seed(data);
    const latest = String((await read()).revision);
    await page.goto(
      url +
        "/?" +
        new URLSearchParams({ group, project: "alpha", view: "review" }),
    );
    const btn = (name) => page.getByRole("button", { name, exact: true });
    await btn(baseline ? "选择立项基线" : "登记项目交付").click();
    const dlg = page.getByRole("dialog");
    const day = baseline
      ? dlg.getByLabel("计划快照")
      : dlg.getByLabel("项目实际交付日");
    if (baseline) await dlg.getByText(/研发预算/).waitFor();
    else await day.fill("2026-12-21");
    const release = Promise.withResolvers();
    let calls = 0;
    await page.route("**/api/plan", async (route) => {
      if (route.request().postDataJSON()?.op === "save") {
        calls++;
        await release.promise;
      }
      await route.continue();
    });
    const submit = btn(baseline ? "设为立项基线" : "确认交付日期");
    let edited = false;
    try {
      await Promise.all([
        page.waitForRequest(
          (req) =>
            req.url().endsWith("/api/plan") &&
            req.postDataJSON()?.op === "save",
        ),
        submit.click(),
      ]);
      if (
        (await day.isEnabled()) &&
        !(await day.evaluate((el) => !!el.closest("[inert]")))
      ) {
        if (baseline) {
          await day.selectOption(old);
          await dlg.getByText(/研发预算/).waitFor();
        } else await day.fill("2026-12-22");
        edited = (await day.inputValue()) === (baseline ? old : "2026-12-22");
        if (await submit.isEnabled()) await submit.click();
      }
    } finally {
      release.resolve();
    }
    await dlg.waitFor({ state: "hidden" });
    const review = (await read()).data.projects[0].review;
    const actual = baseline ? String(review.original) : review.actual;
    console.log({ edited, actual, calls });
    assert.equal(calls, 1);
    if (edited) process.exitCode = 1;
    assert.equal(actual, baseline ? latest : "2026-12-21");
  });
