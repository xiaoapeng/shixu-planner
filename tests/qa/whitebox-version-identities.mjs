import { withGroup } from "./whitebox-group.mjs";
import { sample } from "../../src/domain/sample.ts";
import assert from "node:assert/strict";
for (const mode of ["root", "branch", "names"])
  await withGroup(async ({ seed, page, group, url, read }) => {
    const data = sample(),
      p = data.projects[0];
    data.projects = [p];
    p.features = [];
    const tasks = ["left-item", "right-item"].map((id, i) => ({
      id,
      name: mode === "names" ? ["设计甲", "设计乙"][i] : "接口联调",
      days: 7,
      rate: 1,
      owner: "p0",
      start: "",
    }));
    if (mode === "branch") {
      p.rootTasks = [];
      p.features = tasks.map((t, i) => ({
        id: "parent" + i,
        name: ["支付端", "管理端"][i],
        tasks: [t],
        color: i,
      }));
    } else p.rootTasks = tasks;
    await seed(data);
    tasks.forEach((t, i) => {
      if (mode === "names") t.name = "合并评审";
      else t.rate = i ? 0.6 : 0.4;
    });
    await seed(data);
    const after = await read();
    await page.goto(url + "/?" + new URLSearchParams({ group, project: p.id }));
    const btn = (name) => page.getByRole("button", { name, exact: true });
    await btn("排期工具").click();
    await btn("查看历史版本").click();
    const dlg = page.getByRole("dialog"),
      diff = dlg.locator(".versionDiff");
    await diff.waitFor();
    assert.equal(
      await dlg.getByLabel("对比版本").inputValue(),
      String(after.revision),
    );
    const rows = await diff.locator("article").allInnerTexts();
    console.log(mode, rows.length, rows[0] === rows[1], rows[0]);
    assert.equal(rows.length, 2);
    if (rows[0] === rows[1]) process.exitCode = 1;
  });
