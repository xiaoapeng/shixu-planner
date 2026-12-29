import { withGroup } from "./whitebox-group.mjs";
import { sample } from "../../src/domain/sample.ts";
import assert from "node:assert/strict";
await withGroup(async ({ seed, page, url, group }) => {
  await seed(sample());
  const btn = (name) => page.getByRole("button", { name, exact: true });
  const view = () => new URL(page.url()).searchParams.get("view");
  await page.goto(
    url + "/?" + new URLSearchParams({ group, project: "alpha" }),
  );
  await btn("特性树").click();
  await page.waitForURL(/view=tree/);
  await btn("项目人力").click();
  await page.waitForURL(/view=effort/);
  await page.goBack();
  await page.waitForURL(/view=tree/);
  await page.locator('[data-tree-id="at0"] .childName').click();
  const input = page.locator(".waveInput input");
  await input.fill("0.25");
  await input.blur();
  await page.goForward();
  await btn("继续编辑").click();
  await page.waitForURL(/view=tree/);
  assert.equal(await input.inputValue(), "0.25");
  await btn("取消").click();
  await btn("放弃修改").click();
  await page.locator("dialog[open]").waitFor({ state: "hidden" });
  await page.goForward();
  const forward = view();
  await page.goBack();
  console.log("再次前进", forward, "后退", view());
  assert.equal(forward, "effort", "继续编辑后应保留原来的前进目的地");
});
