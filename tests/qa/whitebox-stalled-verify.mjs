import { delayResponse, delayRoute } from "./whitebox-response-delay.mjs";
import { withGroup } from "./whitebox-group.mjs";
import { sample } from "../../src/domain/sample.ts";
import assert from "node:assert/strict";
const write = process.env.WB_WRITE === "1";
const cases = ["headers", "body", "slow"].flatMap((mode) =>
  (write ? [false] : [false, true]).map((conflict) => ({ mode, conflict })),
);
const results = await Promise.allSettled(
  cases.map(({ mode, conflict }) =>
    withGroup(async ({ page, seed, read, group, url, server }) => {
      const data = sample();
      await seed(data);
      const start = (await read()).revision;
      await page.goto(
        url +
          "/?" +
          new URLSearchParams({ group, project: "alpha", view: "tree" }),
      );
      await page.locator('[data-tree-id="at0"] .childName').click();
      const dlg = page.getByRole("dialog"),
        title = dlg.locator('input[maxlength="80"]').first(),
        save = dlg.getByRole("button", { name: "保存", exact: true });
      await title.fill("核对中断草稿");
      const delay = delayResponse(server, mode);
      let writes = 0,
        status = 0,
        reads = 0,
        polls = 0;
      await page.route("**/api/plan", async (route) => {
        const op = route.request().postDataJSON().op;
        if (op === "save") {
          writes++;
          if (conflict) {
            data.projects[0].name += "新";
            await seed(data);
          }
          if (write) return delayRoute(route);
          if (conflict) return route.continue();
          const res = await route.fetch();
          status = res.status();
          return route.abort("failed");
        }
        if (writes && op === "poll") polls++;
        if (!write && writes && op === "read" && ++reads === 1)
          return delayRoute(route);
        return route.continue();
      });
      page.on("response", (res) => {
        if (
          res.url().endsWith("/api/plan") &&
          res.request().postDataJSON()?.op === "save"
        )
          status = res.status();
      });
      await save.click();
      const result = await delay.wait(page);
      if (write) status = result.status;
      else assert.equal(result.status, 200);
      await page.waitForTimeout(18000);
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      await page.waitForTimeout(1200);
      const track = { ...delay.state, status, writes, reads, polls };
      console.log({
        mode,
        conflict,
        write,
        ...track,
        dialog: await dlg.isVisible(),
      });
      result.finish();
      if (conflict) assert.equal(await title.inputValue(), "核对中断草稿");
      else await dlg.waitFor({ state: "hidden", timeout: 18000 });
      assert.equal((await read()).revision, start + 1);
      assert.equal(track.status, conflict ? 409 : 200);
      assert.equal(track.writes, 1);
      assert.equal(
        track.aborted,
        mode !== "slow",
        mode + " conflict=" + conflict,
      );
    }),
  ),
);
for (const result of results)
  if (result.status === "rejected") console.error(result.reason);
assert.equal(results.filter((r) => r.status === "rejected").length, 0);
