import { withGroup } from "./whitebox-group.mjs";
import { sample } from "../../src/domain/sample.ts";
import assert from "node:assert/strict";
for (const mode of (
  process.env.WB_MODES || "event wait unknown single after nested tab"
).split(" "))
  for (const remote of [false, true])
    await withGroup(async ({ page, seed, read, url, group }) => {
      const data = sample(),
        p = data.projects[0];
      data.projects = [p];
      p.features = [];
      const original = {
        id: "a",
        name: "文档",
        days: 7,
        rate: 0.75,
        owner: "p0",
        start: "2027-01-04",
        profile: [0.5, 0.75],
        delivery: { strategy: "after", unit: "work", testDays: 6, repair: 2 },
      };
      if (["after", "tab"].includes(mode))
        Object.assign(original.delivery, {
          strategy: "custom",
          profile: [0.5, 0.5, 1],
        });
      p.rootTasks = [
        original,
        {
          id: "b",
          name: "对照",
          days: 4,
          rate: 1,
          owner: "p1",
          start: "2027-01-04",
        },
      ];
      await seed(data);
      await page.goto(
        url +
          "/?" +
          new URLSearchParams({ group, project: p.id, view: "tree" }),
      );
      await page.locator('[data-tree-id="a"] .childName').click();
      const dialog = page.getByRole("dialog");
      const title = dialog.locator('input[maxlength="80"]').first();
      await title.fill("新标题");
      const single = ["single", "nested"].includes(mode);
      const custom = ["after", "tab"].includes(mode);
      const select = custom
        ? dialog.getByLabel("修复安排")
        : dialog.locator(single ? ".dualChoice select" : ".modeChoice select");
      await select.selectOption(single ? "single" : custom ? "after" : mode);
      if (mode === "nested") {
        await dialog.locator(".modeChoice select").selectOption("event");
        await dialog.locator(".modeChoice select").selectOption("");
      }
      if (mode === "tab") {
        for (const name of ["依赖", "投入排期"])
          await dialog.getByRole("button", { name, exact: true }).click();
      }
      if (remote) {
        p.rootTasks[1].name = "对照改名";
        await seed(data);
        await dialog.getByText(/已合并最新计划/).waitFor({ timeout: 18000 });
      }
      if (!single && !custom)
        console.log(
          "承诺恢复",
          await dialog.getByText(/可切换至工作量模式恢复原设置/).count(),
        );
      await select.selectOption(single ? "dual" : custom ? "custom" : "");
      await dialog.getByRole("button", { name: "保存", exact: true }).click();
      await dialog.waitFor({ state: "hidden" });
      const jobs = (await read()).data.projects[0].rootTasks;
      assert.equal(jobs[1].name, p.rootTasks[1].name);
      assert.deepEqual(
        jobs[0],
        { ...original, name: "新标题" },
        mode + " " + remote,
      );
    });
