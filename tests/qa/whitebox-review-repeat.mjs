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
    status: "review",
    remaining: 0,
    note: "开发中",
  });
  const before = await read();
  await page.goto(
    url + "/?" + new URLSearchParams({ group, project: "alpha", view: "mine" }),
  );
  const button = (name) => page.getByRole("button", { name, exact: true });
  await button("全部").click();
  await page.locator(".mineEntry").filter({ hasText: "设备注册服务" }).click();
  const dialog = page.getByRole("dialog");
  const save = button("保存反馈");
  assert.ok(await save.isDisabled());
  await button("确认开工").click();
  await dialog.getByLabel("剩余工作量（人日）").fill("2");
  await button("申请完成").click();
  console.log(
    await save.isEnabled(),
    await dialog.locator("[data-draft]").count(),
  );
  if (await save.isEnabled()) {
    await save.click();
    await dialog.waitFor({ state: "hidden" });
  }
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
    "相同的待验收反馈不应因隐藏的剩余量重写",
  );
});
