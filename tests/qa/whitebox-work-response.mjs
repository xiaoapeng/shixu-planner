import { withGroup } from "./whitebox-group.mjs";
import { sample } from "../../src/domain/sample.ts";
import assert from "node:assert/strict";
for (const op of ["logEffort", "progress"])
  for (const mode of ["lost", "truncated"])
    await withGroup(async ({ group, api, url, page, read, seed }) => {
      await seed(sample());
      const { me, revision } = await read();
      await api("bind", { group, revision, account: me.id, person: "p2" });
      const before = await read();
      await page.goto(
        url +
          "/?" +
          new URLSearchParams({ group, project: "alpha", view: "mine" }),
      );
      const btn = (name) => page.getByRole("button", { name, exact: true });
      await btn("全部").click();
      await page
        .locator(".mineEntry")
        .filter({ hasText: "设备注册服务" })
        .click();
      const dlg = page.getByRole("dialog");
      let calls = 0;
      await page.route("**/api/plan", async (route) => {
        if (route.request().postDataJSON()?.op !== op) return route.continue();
        calls++;
        const r = await route.fetch();
        assert.equal(r.status(), 200);
        if (mode === "lost") return route.abort("failed");
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: '{"data":',
        });
      });
      if (op === "logEffort") {
        await dlg.locator(".workLedger summary").click();
        await dlg.getByLabel("实际人日").fill("0.65");
        await btn("确认实际投入").click();
      } else {
        await btn("确认开工").click();
        await dlg.getByLabel("反馈说明").fill("更新核对");
        await btn("保存反馈").click();
      }
      await page.waitForFunction(
        () =>
          !document.querySelector("dialog[open]") ||
          document
            .querySelector(".executionNotice")
            ?.textContent.includes("工作组已更新"),
      );
      if (await btn("已核对，保留输入").count())
        await btn("已核对，保留输入").click();
      if (await btn("载入最新记录").count()) await btn("载入最新记录").click();
      if (await page.getByRole("alertdialog").count())
        await page
          .getByRole("alertdialog")
          .getByRole("button", { name: /放弃/ })
          .click();
      const result = await read();
      assert.equal(result.revision, before.revision + 1);
      assert.equal(calls, 1);
      const actual =
        op === "logEffort"
          ? result.work.ledger.find((x) => x.task === "et0").days
          : result.work.progress.find((x) => x.task === "et0").note;
      assert.equal(actual, op === "logEffort" ? 0.65 : "更新核对");
      const errors = await dlg.locator(".saveFailure").allTextContents();
      console.log({ op, mode, actual, errors });
      if (errors.length) process.exitCode = 1;
    });
