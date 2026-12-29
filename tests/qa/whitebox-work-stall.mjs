import { delayResponse, delayRoute } from "./whitebox-response-delay.mjs";
import { withGroup } from "./whitebox-group.mjs";
import { sample } from "../../src/domain/sample.ts";
import assert from "node:assert/strict";
// Delay only the real local server response. Do not mock fetch or signal.
const runs = await Promise.allSettled(
  ["progress", "logEffort", "save"].flatMap((op) =>
    ["headers", "body"].map((phase) =>
      withGroup(async ({ page, read, api, server, group, seed, url }) => {
        await seed(sample());
        const { me, revision } = await read();
        await api("bind", { group, revision, person: "p2", account: me.id });
        const start = (await read()).revision;
        const delay = delayResponse(server, phase);
        let writes = 0,
          polls = 0;
        await page.route("**/api/plan", async (r) => {
          const request = r.request(),
            kind = request.postDataJSON()?.op;
          if (kind === "poll" && writes) polls++;
          if (kind !== op) return r.continue();
          writes++;
          await delayRoute(r);
        });
        await page.goto(
          url +
            "/?" +
            new URLSearchParams({
              group,
              project: "alpha",
              view: op === "save" ? "tree" : "mine",
            }),
        );
        const btn = (name) => page.getByRole("button", { name, exact: true }),
          dlg = page.getByRole("dialog");
        if (op === "save") {
          await page.locator('[data-tree-id="at0"] .childName').click();
          await dlg.locator('input[maxlength="80"]').first().fill("回执测试");
          await btn("保存").click();
        } else {
          await btn("全部").click();
          await page
            .locator(".mineEntry")
            .filter({ hasText: "设备注册服务" })
            .click();
          if (op === "progress") {
            await btn("确认开工").click();
            await dlg.getByLabel("反馈说明").fill("停传验证");
            await btn("保存反馈").click();
          } else {
            await dlg.locator(".workLedger summary").click();
            await dlg.getByLabel("实际人日").fill("0.65");
            await btn("确认实际投入").click();
          }
        }
        const { status, finish } = await delay.wait(page);
        try {
          await page.waitForTimeout(19000);
          await page.evaluate(() => window.dispatchEvent(new Event("focus")));
          await page.waitForTimeout(1400);
          const after = await read();
          const { aborted } = delay.state;
          console.log({
            op,
            phase,
            status,
            aborted,
            writes,
            polls,
            delta: after.revision - start,
            disabled: await dlg.locator("button:disabled").allTextContents(),
          });
          assert.equal(status, 200);
          assert.equal(after.revision, start + 1);
          assert.equal(writes, 1);
          if (op === "progress")
            assert.equal(after.work.progress[0].note, "停传验证");
          if (op === "logEffort") assert.equal(after.work.ledger[0].days, 0.65);
          assert.ok(aborted && polls > 0, op + " " + phase + " stalled");
        } finally {
          finish();
        }
      }),
    ),
  ),
);
for (const r of runs)
  if (r.status === "rejected") {
    console.error(r.reason);
    process.exitCode = 1;
  }
