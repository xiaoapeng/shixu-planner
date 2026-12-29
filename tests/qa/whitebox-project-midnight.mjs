import { withGroup } from "./whitebox-group.mjs";
import { sample } from "../../src/domain/sample.ts";
import assert from "node:assert/strict";
for (const manual of [true, false])
  await withGroup(async ({ seed, page, url, group, read }) => {
    await seed(sample());
    await page.clock.install({ time: new Date("2026-12-28T15:59:30Z") });
    await page.clock.pauseAt(new Date("2026-12-28T15:59:58Z"));
    await page.goto(
      url +
        "/?" +
        new URLSearchParams({ group, project: "alpha", view: "review" }),
    );
    const btn = (name) => page.getByRole("button", { name, exact: true });
    await btn("登记项目交付").click();
    const form = page.getByRole("dialog"),
      day = form.getByLabel("项目实际交付日");
    assert.equal(await day.inputValue(), "2026-12-28");
    if (manual) await day.fill("2026-12-21");
    await page.clock.fastForward(2600);
    await page.waitForFunction(
      () =>
        document.querySelector('dialog input[type="date"]')?.max ===
        "2026-12-29",
      null,
      { polling: 100, timeout: 2000 },
    );
    assert.equal(await form.locator("[data-draft]").count(), Number(manual));
    const value = await day.inputValue();
    await btn("确认交付日期").click();
    await form.waitFor({ state: "hidden" });
    const actual = (await read()).data.projects[0].review.actual;
    console.log({ manual, value, actual });
    assert.equal(actual, manual ? "2026-12-21" : "2026-12-29");
  });
