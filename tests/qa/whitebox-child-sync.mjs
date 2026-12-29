import { withGroup } from "./whitebox-group.mjs";
import { sample } from "../../src/domain/sample.ts";
import assert from "node:assert/strict";
await withGroup(async ({ page, url, group, seed, read }) => {
  const data = sample();
  await seed(data);
  await page.goto(
    url + "/?" + new URLSearchParams({ group, project: "alpha", view: "tree" }),
  );
  await page
    .locator('[data-tree-id="at0"]')
    .getByRole("button", { name: "添加子项", exact: true })
    .click();
  const title = page.getByLabel("子项名称"),
    text = "原工作交接说明和后续待办";
  await title.fill(text);
  const other = data.projects.find((p) => p.id === "beta");
  other.name += "改名";
  await seed(data);
  await page
    .getByRole("dialog", { name: "计划已更新" })
    .or(page.getByText(/已合并最新计划/))
    .first()
    .waitFor({ timeout: 16000 });
  const dialog = page.getByRole("dialog");
  const readable =
    ((await title.isVisible()) && (await title.inputValue()) === text) ||
    (await dialog.innerText()).includes(text);
  console.log(
    await dialog.innerText(),
    readable,
    await dialog.locator("[data-draft]").count(),
  );
  assert.equal((await read()).data.projects[0].features[0].tasks[0].id, "at0");
  assert.ok(readable, "另一项目改名不应令未保存的子项名称消失");
});
