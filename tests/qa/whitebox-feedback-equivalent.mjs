import { withGroup } from "./whitebox-group.mjs";
import { sample } from "../../src/domain/sample.ts";
import assert from "node:assert/strict";
for (const input of ["0.65", "0.651", "0.650", "6.5e-1", " 0.65"]) {
  await withGroup(async ({ seed, api, read, page, group, url }) => {
    await seed(sample());
    const { me, revision } = await read();
    await api("bind", { group, revision, account: me.id, person: "p2" });
    await api("progress", {
      group,
      revision: (await read()).revision,
      task: "et0",
      status: "active",
      note: "开发中",
      remaining: 0.65,
    });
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
    const field = page.getByLabel("剩余工作量（人日）");
    await field.fill(input);
    await field.blur();
    const invalid = await field.evaluate((e) => !e.validity.valid);
    await page.locator(".workLedger summary").first().click();
    const editable = await page.getByLabel("实际人日").isEditable();
    const dirty = await page.locator(".executionForm[data-draft]").count();
    await page.keyboard.press("Escape");
    await page.waitForTimeout(300);
    const retained = await field.count(),
      prompt = await page.getByRole("alertdialog").count();
    console.log({ input, invalid, dirty, editable, retained, prompt });
    if (invalid && (!retained || !prompt || !dirty || editable))
      process.exitCode = 1;
    assert.equal((await read()).work.progress[0].remaining, 0.65);
  });
}
