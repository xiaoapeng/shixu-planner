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
  const note = page.getByLabel("反馈说明");
  const draft = "待补充验收说明，请核对测试记录";
  await note.fill(draft);
  assert.equal(await dialog.locator("[data-draft]").count(), 1);
  await api("accept", {
    group,
    revision: before.revision,
    task: "et0",
    actual: "2026-12-21",
  });
  await dialog.getByText(/工作组已更新/).waitFor({ timeout: 18000 });
  console.log(
    "反馈可见",
    await note.isVisible(),
    "草稿",
    await dialog.locator("[data-draft]").count(),
  );
  const visible =
    ((await note.isVisible()) && (await note.inputValue()) === draft) ||
    (await dialog.innerText()).includes(draft);
  await dialog.getByRole("button", { name: "关闭", exact: true }).click();
  console.log("放弃提示", await page.getByRole("alertdialog").isVisible());
  assert.ok(visible, "同账号另一端验收后应允许复制未保存的说明");
  assert.ok(await page.getByRole("alertdialog").isVisible());
});
