import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
import { schedule } from "../../src/domain/plan.ts";
const failures = [];
for (const amount of [0, 0.35, 1])
  await studio(
    (p, data) => {
      p.from = "2027-01-04";
      Object.assign(p.rootTasks[0], { owner: "p2", start: p.from });
      Object.assign(p.rootTasks[1], { owner: "p2", start: "2027-01-07" });
      p.studio = { order: [..."abcd"], batches: [["a", "b"]], fixed: [] };
      data.projects.push({
        ...p,
        id: "q",
        name: "外项",
        studio: undefined,
        rootTasks: [{ ...p.rootTasks[2], id: "ext" }],
      });
    },
    async ({ page, btn, dialog, row, read, save, rebase, openStudio }) => {
      await row("a").locator(".studioName").click();
      await btn("管理批次").click();
      await btn("清除整批日期与人选，保留依赖").click();
      await row("a").locator(".studioPick").click();
      await row("b")
        .locator(".studioPick")
        .click({ modifiers: ["Shift"] });
      await btn("分给周宁").click();
      await btn("确认落位").click();
      await btn("预览更改").click();
      const before = await dialog.locator(".studioPanelBody").innerText();
      await page.keyboard.press("Escape");
      const data = (await read()).data;
      data.projects[1].name += "改名";
      if (amount)
        Object.assign(data.projects[1].rootTasks[0], {
          owner: "p2",
          start: "2027-01-04",
          days: amount,
          rate: amount,
        });
      await save(data);
      await rebase();
      if (!(await btn("预览更改").isEnabled())) {
        console.log({
          amount,
          notice: (await dialog.innerText())
            .split("\n")
            .filter((x) => x.includes("未完成")),
        });
        assert.ok(amount);
        assert.equal((await read()).revision, 3);
        return;
      }
      await btn("预览更改").click();
      const after = await dialog.locator(".studioPanelBody").innerText();
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
      await page.reload();
      await openStudio();
      await row("a").waitFor();
      const latest = await read();
      const [a, b] = latest.data.projects[0].rootTasks;
      const slots = schedule(a, latest.data.calendar).slots.map((s) => s.load);
      console.log({ amount, before, after, saved: [a.start, b.start], slots });
      assert.deepEqual(data.projects[1], latest.data.projects[1]);
      if (a.start !== "2027-01-04" || slots.length !== 1) failures.push(amount);
    },
  );
assert.deepEqual(failures, []);
