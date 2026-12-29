import { withGroup } from "./whitebox-group.mjs";
import { sample } from "../../src/domain/sample.ts";
import assert from "node:assert/strict";
await withGroup(async ({ page, url, group, read, api, seed }) => {
  const data = sample();
  await seed(data);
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
  assert.ok(await btn("确认实际投入").isEnabled());
  data.projects[0].name += "改名";
  await seed(data);
  await btn("载入最新记录").waitFor({ timeout: 20000 });
  const keep = btn("已核对，保留输入");
  const fallback = btn("保留输入继续编辑");
  console.log({
    value: await value.inputValue(),
    keep: (await keep.count()) && (await keep.isEnabled()),
    fallback: await fallback.count(),
    cancel: await btn("取消输入").isEnabled(),
  });
  const action = (await fallback.count()) ? fallback : keep;
  assert.ok(
    await action.isEnabled(),
    "无关项目改名后应该能够核对并保留实际投入草稿",
  );
  await action.click();
  assert.equal(await value.inputValue(), "0.65");
  await btn("确认实际投入").click();
  await page
    .locator(".workLedger summary")
    .filter({ hasText: "0.65 人日" })
    .waitFor();
  assert.equal(
    (await read()).work.ledger.find((r) => r.task === "et0").days,
    0.65,
  );
});
