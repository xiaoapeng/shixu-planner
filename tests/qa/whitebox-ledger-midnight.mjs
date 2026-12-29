import { withGroup } from "./whitebox-group.mjs";
import { sample } from "../../src/domain/sample.ts";
import assert from "node:assert/strict";
for (const mode of ["manual", "pending", "closed", "fresh"])
  await withGroup(async ({ page, url, group, read, api, seed }) => {
    await seed(sample());
    const { revision, me } = await read();
    await api("bind", { group, revision, account: me.id, person: "p2" });
    if (mode === "closed") {
      await api("progress", {
        group,
        task: "et0",
        status: "review",
        remaining: 0,
        revision: (await read()).revision,
      });
      await api("accept", {
        group,
        task: "et0",
        actual: "2026-12-25",
        revision: (await read()).revision,
      });
    }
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
    const openLedger = async () => {
      await page.locator(".workLedger > summary").click();
      return page.getByLabel("投入日期").inputValue();
    };
    const value = page.getByLabel("实际人日");
    if (mode === "manual" || mode === "pending") {
      await openLedger();
      if (mode === "manual")
        await page.getByLabel("投入日期").fill("2026-12-26");
      else await value.fill("0.65");
    }
    await page.clock.fastForward(2600);
    await page.locator(".mineHead").filter({ hasText: "2026-12-29" }).waitFor();
    const first =
      mode === "closed" || mode === "fresh"
        ? await openLedger()
        : await page.getByLabel("投入日期").inputValue();
    if (mode !== "pending") await value.fill("0.65");
    else assert.equal(await value.inputValue(), "0.65");
    await btn("确认实际投入").click();
    await btn("取消输入").waitFor({ state: "hidden" });
    const saved = (await read()).work.ledger.find((e) => e.task === "et0");
    await btn("关闭详情").click();
    await page
      .locator(".mineEntry")
      .filter({ hasText: "设备注册服务" })
      .click();
    const reopened = await openLedger();
    console.log(mode, first, saved.day, reopened);
    const expected = {
      manual: "2026-12-26",
      pending: "2026-12-28",
      closed: "2026-12-25",
      fresh: "2026-12-29",
    };
    assert.equal(saved.day, expected[mode]);
    if (mode !== "fresh") return;
    assert.equal(first, reopened, "跨日后第一次展开投入日期应与重新打开一致");
    assert.equal(saved.day, "2026-12-29");
  });
