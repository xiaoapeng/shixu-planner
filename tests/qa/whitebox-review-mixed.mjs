import { withGroup } from "./whitebox-group.mjs";
import { sample } from "../../src/domain/sample.ts";
import assert from "node:assert/strict";
for (const dateFirst of [true, false])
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
      note: "待验收",
    });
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
    const dlg = page.getByRole("dialog"),
      actual = dlg.getByLabel("实际完成日期"),
      note = dlg.getByLabel("反馈说明");
    for (const field of dateFirst ? [actual, note] : [note, actual]) {
      if (await field.isEditable())
        await field.fill(field === actual ? "2026-12-21" : "补充验收说明");
    }
    if (
      (await actual.inputValue()) !== "2026-12-21" ||
      (await note.inputValue()) !== "补充验收说明" ||
      (await btn("保存反馈").isDisabled())
    )
      return;
    await btn("保存反馈").click();
    if (await page.getByRole("alertdialog").count()) return;
    await page.waitForFunction(
      () =>
        !document.querySelector("dialog[open]") ||
        document.querySelector(".executionNotice") ||
        document.querySelector(".saveFailure"),
    );
    const after = await read();
    console.log({
      dateFirst,
      before: before.revision,
      after: after.revision,
      visible: await dlg.count(),
      date: (await actual.count()) ? await actual.inputValue() : null,
      feedback: after.work.progress.find((p) => p.task === "et0")?.note,
    });
    if (!(await actual.count()) || (await actual.inputValue()) !== "2026-12-21")
      process.exitCode = 1;
    assert.ok(after.revision <= before.revision + 1);
  });
