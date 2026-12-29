import { withGroup } from "./whitebox-group.mjs";
import { sample } from "../../src/domain/sample.ts";
import assert from "node:assert/strict";
await withGroup(async ({ seed, page, url, group, read }) => {
  const d = sample();
  await seed(d);
  const first = (await read()).revision;
  for (const suffix of ["甲", "乙"]) {
    d.projects[0].name += suffix;
    await seed(d);
  }
  await page.goto(
    url + "/?" + new URLSearchParams({ group, project: "alpha" }),
  );
  const btn = (name) => page.getByRole("button", { name, exact: true });
  const calls = [];
  let lose = true;
  await page.route("**/api/plan", async (route) => {
    const body = route.request().postDataJSON();
    if (body?.op === "version") {
      calls.push(body.revision);
      if (lose && body.revision === first + 1) {
        lose = false;
        return route.fulfill({
          status: 503,
          json: { error: "旧版本读取中断" },
        });
      }
    }
    return route.continue();
  });
  await btn("排期工具").click();
  await btn("查看历史版本").click();
  const dlg = page.getByRole("dialog");
  const err = dlg.getByRole("alert").filter({ hasText: "旧版本读取中断" });
  await err.waitFor();
  await dlg.getByLabel("原版本").selectOption(String(first));
  await dlg.locator(".versionDiff").waitFor();
  console.log({ calls, alerts: await err.allTextContents() });
  assert.equal(
    await err.count(),
    0,
    "切换版本并成功加载对比后，不应提示上一组快照读取失败",
  );
});
