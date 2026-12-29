import { withGroup } from "./whitebox-group.mjs";
import { sample } from "../../src/domain/sample.ts";
import assert from "node:assert/strict";
for (const mode of ["kind", "order", "profile", "legacy", "renumber"])
  await withGroup(async ({ seed, page, group, url, read }) => {
    const data = sample();
    const tasks = data.projects[0].features[0].tasks;
    tasks.forEach((t, i) => (t.order = i));
    if (mode === "profile") {
      tasks[0].start = "";
      tasks[0].profile = [0.25];
    }
    await seed(data);
    const before = await read();
    if (mode === "kind") tasks[0].kind = "接口开发";
    else if (mode === "profile") tasks[0].profile = [0.75];
    else if (mode === "legacy") tasks[0].kind = "L3";
    else if (mode === "renumber")
      tasks.forEach((t, i) => (t.order = 10 * (i + 1)));
    else [tasks[0].order, tasks[1].order] = [tasks[1].order, tasks[0].order];
    await seed(data);
    const after = await read();
    const key =
      mode === "legacy" ? "kind" : mode === "renumber" ? "order" : mode;
    assert.notDeepEqual(
      before.data.projects[0].features[0].tasks[0][key],
      after.data.projects[0].features[0].tasks[0][key],
    );
    await page.goto(
      url + "/?" + new URLSearchParams({ group, project: "alpha" }),
    );
    const btn = (name) => page.getByRole("button", { name, exact: true });
    await btn("排期工具").click();
    await btn("查看历史版本").click();
    const dlg = page.getByRole("dialog");
    const diff = dlg.locator(".versionDiff");
    await diff.waitFor();
    assert.equal(
      await dlg.getByLabel("原版本").inputValue(),
      String(before.revision),
    );
    assert.equal(
      await dlg.getByLabel("对比版本").inputValue(),
      String(after.revision),
    );
    console.log(mode, (await diff.innerText()).slice(0, 110));
    if (
      Boolean(await diff.locator("article").count()) ===
      ["legacy", "renumber"].includes(mode)
    )
      process.exitCode = 1;
  });
