import { withGroup } from "./whitebox-group.mjs";
import assert from "node:assert/strict";
import { sample } from "../../src/domain/sample.ts";
for (const removeSelf of [false, true])
  await withGroup(async ({ page, url, group, seed, read }) => {
    const data = sample();
    data.people[0].windows = [
      { from: "2027-01-04", to: "2027-01-06", rate: 1 },
      { from: "2027-01-11", to: "2027-01-13", rate: 0.5 },
    ];
    await seed(data);
    await page.goto(
      url +
        "/?" +
        new URLSearchParams({ group, project: "alpha", view: "workload" }),
    );
    await page.getByRole("button", { name: "人力池", exact: true }).click();
    await page
      .locator("tr")
      .filter({ hasText: "林晓" })
      .getByRole("button", { name: "编辑", exact: true })
      .click();
    const dialog = page.getByRole("dialog");
    const fields = dialog.getByLabel("时段可用人力");
    await fields.nth(1).selectText();
    await fields.nth(1).pressSequentially("0.123");
    assert.equal(await dialog.locator("input:invalid").count(), 1);
    await dialog
      .locator(".window button.icon")
      .nth(removeSelf ? 1 : 0)
      .click();
    if (removeSelf)
      await dialog
        .getByRole("button", { name: "撤销草稿修改", exact: true })
        .click();
    console.log(
      removeSelf ? "删本行后撤销" : "删前行",
      await fields.last().inputValue(),
      await dialog.locator("input:invalid").count(),
    );
    if (await dialog.locator("input:invalid").count()) {
      assert.equal(await fields.last().inputValue(), "0.123");
      await fields.last().fill("0.35");
      await dialog.getByRole("button", { name: "保存", exact: true }).click();
      await dialog.waitFor({ state: "hidden" });
      const windows = (await read()).data.people.find(
        (p) => p.id === "p0",
      ).windows;
      assert.deepEqual(windows.at(-1), {
        from: "2027-01-11",
        to: "2027-01-13",
        rate: 0.35,
      });
      return;
    }
    await dialog.getByRole("button", { name: "保存", exact: true }).click();
    await dialog.waitFor({ state: "hidden" });
    const windows = (await read()).data.people.find(
      (p) => p.id === "p0",
    ).windows;
    console.log(windows);
    assert.notEqual(
      windows.at(-1).rate,
      0.12,
      "移除时段或撤销不应使无效前缀落库",
    );
  });
