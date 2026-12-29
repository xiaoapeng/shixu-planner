import { withGroup } from "./whitebox-group.mjs";
import { sample } from "../../src/domain/sample.ts";
import assert from "node:assert/strict";
await withGroup(async ({ page, seed, read, api, url, group }) => {
  await seed(sample());
  const { me, revision } = await read();
  await api("bind", { group, account: me.id, person: "p2", revision });
  await page.goto(
    url + "/?" + new URLSearchParams({ group, project: "alpha", view: "mine" }),
  );
  const btn = (name) => page.getByRole("button", { name, exact: true });
  await btn("全部").click();
  await page.locator(".mineEntry").filter({ hasText: "设备注册服务" }).click();
  await btn("确认开工").click();
  const input = page.getByLabel("剩余工作量（人日）");
  await input.pressSequentially("0.123");
  assert.equal(await input.evaluate((e) => e.checkValidity()), false);
  await btn("申请完成").click();
  await btn("确认开工").click();
  console.log(await input.inputValue());
  if (
    !(await input.evaluate((e) => e.checkValidity())) ||
    (await btn("保存反馈").isDisabled())
  )
    return;
  await btn("保存反馈").click();
  await page.getByRole("dialog").waitFor({ state: "hidden" });
  const result = await read();
  const record = result.work.progress.find((x) => x.task === "et0");
  console.log(record);
  assert.notEqual(record?.remaining, 0.12);
});
