import { withGroup } from "./whitebox-group.mjs";
import { sample } from "../../src/domain/sample.ts";
import assert from "node:assert/strict";
for (const mode of ["clean", "ledger", "manual"])
  await withGroup(async ({ page, url, group, seed, read, api }) => {
    const logging = mode === "ledger";
    await seed(sample());
    const { revision, me } = await read();
    await api("bind", { group, revision, account: me.id, person: "p2" });
    await api("progress", {
      group,
      revision: (await read()).revision,
      task: "et0",
      status: "review",
      remaining: 0,
    });
    await page.clock.install({ time: new Date("2026-12-28T15:59:30Z") });
    await page.clock.pauseAt(new Date("2026-12-28T15:59:58Z"));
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
    await dlg.locator(".workLedger summary").click();
    const value = dlg.getByLabel("实际人日");
    assert.ok(await value.isEnabled());
    assert.equal(await dlg.locator("[data-draft]").count(), 0);
    const actual = dlg.getByLabel("实际完成日期");
    assert.equal(await actual.inputValue(), "2026-12-28");
    if (mode === "manual") await actual.fill("2026-12-27");
    if (logging) await value.fill("0.65");
    await page.clock.fastForward(2600);
    await page.locator(".mineHead").filter({ hasText: "2026-12-29" }).waitFor();
    if (mode === "manual") {
      assert.equal(await actual.inputValue(), "2026-12-27");
      await btn("关闭详情").click();
      assert.ok(await page.getByRole("alertdialog").isVisible());
      return;
    }
    assert.equal(await actual.inputValue(), "2026-12-29");
    if (logging) {
      assert.equal(await value.inputValue(), "0.65");
      assert.ok(await btn("取消输入").isEnabled());
      assert.ok(await btn("确认实际投入").isEnabled());
    }
    const dirty = await dlg.locator("[data-draft]").count();
    console.log({
      logging,
      dirty,
      enabled: await value.isEnabled(),
      cancel: logging && (await btn("取消输入").isEnabled()),
      save: await btn("确认实际投入").isEnabled(),
    });
    if (!(await value.isEnabled()) || (!logging && dirty)) process.exitCode = 1;
    if (!logging) {
      await btn("关闭详情").click();
      assert.equal(await page.getByRole("alertdialog").isVisible(), false);
    }
  });
