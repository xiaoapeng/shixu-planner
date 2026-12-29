import { withGroup } from "./whitebox-group.mjs";
import { sample } from "../../src/domain/sample.ts";
import assert from "node:assert/strict";
for (const timing of (process.env.WB_LATE || "before between after").split(" "))
  for (const revert of [true, false])
    await withGroup(async ({ seed, page, read, group, url }) => {
      const data = sample();
      data.calendar = {};
      await seed(data);
      const start = (await read()).revision;
      await page.goto(
        url +
          "/?" +
          new URLSearchParams({ group, project: "alpha", view: "calendar" }),
      );
      const day = (n) =>
          page.locator('.month button[title^="2027-01-0' + n + '"]'),
        apply = page.getByRole("button", { name: "应用更改", exact: true });
      const gate = Promise.withResolvers(),
        blocked = Promise.withResolvers();
      let prior,
        reads = 0,
        writes = 0,
        late;
      async function commit() {
        const r = await page.request.post(url + "/api/plan", {
          headers: { origin: url, "x-shixu": "1" },
          data: prior,
        });
        late = r.status();
      }
      await day(5).click();
      await page.route("**/api/plan", async (r) => {
        const req = r.request().postDataJSON();
        if (req.op === "save") {
          writes++;
          if (!prior) {
            prior = req;
            return r.abort();
          }
          if (writes === 2 && timing === "between") await commit();
          if (
            writes === 2 &&
            ["lostTwice", "readUnchanged", "readFirst"].includes(timing)
          ) {
            if (timing === "readFirst") await commit();
            return r.abort();
          }
        }
        if (
          prior &&
          req.op === "read" &&
          (++reads === 1 || (reads === 3 && timing === "lostTwice"))
        )
          return r.abort();
        if (prior && req.op === "poll") {
          blocked.resolve();
          await gate.promise;
        }
        await r.continue();
      });
      try {
        await apply.click();
        await blocked.promise;
        await day(revert ? 5 : 7).click();
        if (timing === "before") await commit();
        await apply.click();
        await page.waitForTimeout(500);
        if (!late) await commit();
      } finally {
        gate.resolve();
      }
      await page.waitForTimeout(350);
      const draft = await apply.isVisible();
      if (draft) {
        await apply.click();
        await page.waitForTimeout(450);
      }
      const after = await read();
      console.log({
        timing,
        revert,
        late,
        writes,
        reads,
        draft,
        cal: after.data.calendar,
        delta: after.revision - start,
        notice: await page.locator(".calendarActions .error").allTextContents(),
      });
      assert.ok([200, 409].includes(late));
      if (
        after.revision !== start + (late === 200 ? 2 : 1) ||
        (revert
          ? after.data.calendar["2027-01-05"] === false
          : after.data.calendar["2027-01-07"] !== false)
      )
        process.exitCode = 1;
    });
