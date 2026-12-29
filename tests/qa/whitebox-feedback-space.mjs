import { withGroup } from "./whitebox-group.mjs";
import { sample } from "../../src/domain/sample.ts";
import assert from "node:assert/strict";
await withGroup(async ({ page, url, group, read, api, seed }) => {
  await seed(sample());
  const { revision, me } = await read();
  await api("bind", { group, revision, account: me.id, person: "p2" });
  await api("progress", {
    group,
    revision: (await read()).revision,
    task: "et0",
    status: "active",
    note: "开发中",
  });
  const before = await read();
  await page.goto(
    url + "/?" + new URLSearchParams({ group, project: "alpha", view: "mine" }),
  );
  const btn = (name) => page.getByRole("button", { name, exact: true });
  await btn("全部").click();
  await page.locator(".mineEntry").filter({ hasText: "设备注册服务" }).click();
  const input = page.getByLabel("反馈说明");
  assert.equal(await input.inputValue(), "开发中");
  assert.ok(await btn("保存反馈").isDisabled());
  await input.fill(" 开发中 ");
  await input.blur();
  if (await btn("保存反馈").isDisabled()) return;
  await btn("取消").click();
  const prompt = page.getByRole("alertdialog");
  console.log("放弃提示", await prompt.isVisible());
  if (await prompt.isVisible()) await btn("继续编辑").click();
  else return;
  await btn("保存反馈").click();
  await page.getByRole("dialog").waitFor({ state: "hidden" });
  const after = await read();
  console.log(
    before.revision,
    after.revision,
    before.work.progress,
    after.work.progress,
  );
  assert.equal(
    after.revision,
    before.revision,
    "反馈保存内容相同时不应生成新版本",
  );
});
