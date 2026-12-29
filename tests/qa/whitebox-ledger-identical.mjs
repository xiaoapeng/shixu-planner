import { withGroup } from "./whitebox-group.mjs";
import { sample } from "../../src/domain/sample.ts";
import assert from "node:assert/strict";
await withGroup(async ({ page, url, group, read, api, seed }) => {
  await seed(sample());
  const { revision, me } = await read();
  await api("bind", { group, revision, account: me.id, person: "p2" });
  await page.goto(
    url + "/?" + new URLSearchParams({ group, project: "alpha", view: "mine" }),
  );
  const btn = (name) => page.getByRole("button", { name, exact: true });
  await btn("全部").click();
  await page.locator(".mineEntry").filter({ hasText: "设备注册服务" }).click();
  await page.locator(".workLedger summary").click();
  const value = page.getByLabel("实际人日");
  await value.fill("0.65");
  await value.blur();
  const day = await page.getByLabel("投入日期").inputValue();
  await api("logEffort", {
    group,
    task: "et0",
    revision: (await read()).revision,
    day,
    stage: "development",
    days: 0.65,
  });
  const before = await read();
  await page
    .locator(".workLedger summary")
    .filter({ hasText: "0.65 人日" })
    .waitFor({ timeout: 18000 });
  const keep = btn("已核对，保留输入");
  if (!(await keep.count())) return;
  await keep.click();
  console.log(await page.locator(".workLedger fieldset").innerText());
  if (!(await btn("更新实际投入").isEnabled())) return;
  await btn("更新实际投入").click();
  await btn("取消输入").waitFor({ state: "hidden" });
  const after = await read();
  console.log(
    [before, after].map((x) => [
      x.revision,
      x.work.ledger.filter((e) => e.task === "et0").map((e) => e.days),
      x.work.events.filter((e) => e.task === "et0").length,
    ]),
  );
  assert.equal(after.revision, before.revision);
});
