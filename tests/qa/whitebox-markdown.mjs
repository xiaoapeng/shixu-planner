import assert from "node:assert/strict";
import { sample } from "../../src/domain/sample.ts";
import { withGroup } from "./whitebox-group.mjs";
await withGroup(async ({ page, url, seed, read, group }) => {
  const data = sample();
  const item = (d) =>
    d.projects[0].features.flatMap((f) => f.tasks).find((t) => t.id === "at0");
  const before = [
    "## 接口验收",
    "段落里的 **重点** 和 ~~旧值~~",
    "![旧图](./demo.png)",
    "注释[^a]",
    "[^a]: 脚注说明",
    "<!-- 保留说明 -->",
    "- [x] 任务一",
    "| 项目 | 日期 |\n| --- | --- |\n| A | 周五 |",
    "末尾",
  ].join("\n\n");
  item(data).description = before;
  await seed(data);
  await page.goto(
    url + "/?" + new URLSearchParams({ group, project: "alpha", view: "tree" }),
  );
  const dlg = page.getByRole("dialog"),
    btn = (name) => dlg.getByRole("button", { name, exact: true });
  const rich = page
    .locator(".mdEditor .ProseMirror[contenteditable=true]")
    .first();
  async function open() {
    await page.locator('[data-tree-id="at0"] .childName').click();
    await dlg.getByRole("button", { name: /^特性描述/ }).click();
    await rich.waitFor();
  }
  async function save() {
    if (await btn("返回表单").isVisible()) await btn("返回表单").click();
    await btn("保存").click();
    await dlg.waitFor({ state: "hidden" });
    return item((await read()).data).description;
  }
  await open();
  await rich.locator("p").filter({ hasText: "末尾" }).click();
  await page.keyboard.press("End");
  await page.keyboard.insertText("补记");
  await btn("源码").click();
  const edited = await save();
  console.log("修改末尾后", JSON.stringify(edited));
  await open();
  await rich.click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("Backspace");
  await btn("源码").click();
  const cleared = await save();
  console.log("清空后", JSON.stringify(cleared));
  assert.equal(edited.trimEnd(), before + "补记");
  assert.ok(!cleared);
});
