import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
for (const change of ["name", "days", "profile"])
  await studio(
    (p) => {
      Object.assign(p.rootTasks[0], {
        owner: "p2",
        days: 1,
        rate: 0.5,
        start: "2027-01-04",
      });
      p.studio = { order: ["a", "b", "c", "d"], batches: [], fixed: [] };
    },
    async ({ row, btn, dialog, read, save, rebase }) => {
      await row("a").locator(".studioPick").click();
      await btn("设为固定投入").click();
      await dialog.getByLabel("固定开始日期").fill("2027-01-04");
      await dialog.getByLabel("固定结束日期").fill("2027-01-05");
      await dialog.getByLabel("每工作日投入（人日）").fill("0.5");
      await btn("应用固定投入").click();
      const latest = await read();
      const a = latest.data.projects[0].rootTasks[0];
      if (change === "days") a.days = 1.5;
      if (change === "profile") a.profile = [0.3, 0.7];
      if (change === "name") a.name = "新名称";
      await save(latest.data);
      await rebase();
      console.log(
        change,
        (await dialog.innerText())
          .split("\n")
          .filter((t) => t.includes("重算")),
      );
      if (await btn("预览更改").isEnabled()) {
        await btn("预览更改").click();
        const text = await dialog.locator(".studioPanelBody").innerText();
        console.log(text);
        assert.match(text, /固定/);
        if (change === "profile") assert.match(text, /每日投入已调整/);
        if (change === "days") assert.match(text, /1.5 人日/);
        if (change === "name") assert.match(text, /新名称/);
      } else assert.notEqual(change, "name");
      assert.deepEqual((await read()).data.projects[0].rootTasks[0], a);
    },
  );
