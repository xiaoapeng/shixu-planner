import { withGroup } from "./whitebox-group.mjs";
import { sample } from "../../src/domain/sample.ts";
import assert from "node:assert/strict";
for (const mode of ["开发", "修复", "策略"])
  await withGroup(async ({ page, url, group, seed }) => {
    const data = sample(),
      p = data.projects[0];
    data.projects = [p];
    p.features = [];
    const job = {
      id: "a",
      name: "对照",
      days: 7,
      rate: 1,
      owner: "p0",
      start: "",
      profile: [0.25, 0.75],
      delivery: {
        strategy: "custom",
        repair: 1,
        testDays: 3,
        unit: "work",
        profile: [0.25, 0.75],
      },
    };
    p.rootTasks = [job];
    await seed(data);
    if (mode === "开发") job.profile.reverse();
    else if (mode === "修复") job.delivery.profile.reverse();
    else {
      job.delivery.strategy = "after";
      delete job.delivery.profile;
    }
    await seed(data);
    await page.goto(url + "/?" + new URLSearchParams({ group, project: p.id }));
    const button = (name) => page.getByRole("button", { name, exact: true });
    await button("排期工具").click();
    await button("查看历史版本").click();
    const diff = page.locator(".versionDiff article");
    const line = await diff.innerText();
    console.log(mode, line);
    if (mode === "策略") {
      if (!line.includes("自定义") || !line.includes("集中"))
        process.exitCode = 1;
    } else if (!line.includes("0.25") || !line.includes("0.75"))
      process.exitCode = 1;
    assert.equal(await diff.count(), 1);
  });
