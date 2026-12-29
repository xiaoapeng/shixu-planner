import { withGroup } from "./whitebox-group.mjs";
import { sample } from "../../src/domain/sample.ts";
import assert from "node:assert/strict";
await withGroup(async ({ seed, read, page, url, group, api }) => {
  await seed(sample());
  const { revision } = await read();
  await page.goto(
    url + "/?" + new URLSearchParams({ group, project: "alpha" }),
  );
  const btn = (name) => page.getByRole("button", { name, exact: true });
  await btn("排期工具").click();
  await btn("查看历史版本").click();
  const reason = page.getByLabel("评审结论");
  await reason.fill("初次结论");
  const held = Promise.withResolvers();
  await page.route("**/api/plan", async (route) => {
    if (route.request().postDataJSON()?.op === "snapshot") await held.promise;
    await route.continue();
  });
  const sent = page.waitForRequest(
    (req) =>
      req.url().endsWith("/api/plan") && req.postDataJSON()?.op === "snapshot",
  );
  let edited = false;
  try {
    await btn("保存评审快照").click();
    await sent;
    if (
      (await reason.isEditable()) &&
      !(await reason.evaluate((el) => !!el.closest("[inert]")))
    ) {
      await reason.fill("更新后的结论");
      edited = (await reason.inputValue()) === "更新后的结论";
    }
  } finally {
    held.resolve();
  }
  await page.waitForFunction(
    () =>
      !document.querySelector("dialog[open]") ||
      !document.querySelector(".versionSave button.primary:disabled"),
  );
  const { versions } = await api("versions", { group });
  const closed = !(await reason.count());
  console.log({ edited, closed, recorded: versions[0].reason });
  assert.equal(versions[0].revision, revision + 1);
  assert.equal(versions[0].reason, "初次结论");
  if (edited) {
    assert.ok(!closed, "快照提交期间不应丢弃后续编辑的结论");
    assert.equal(await reason.inputValue(), "更新后的结论");
  }
});
