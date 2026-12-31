import assert from "node:assert/strict";
import { schedule } from "../../src/domain/plan.ts";
import { studio } from "../qa/studio-wb-fixture.mjs";

// A Friday delivery suggests Saturday. The assignee only has half a day
// left on Monday, and the first proposed bar is off the January screen.
for (const place of [false, true]) {
  process.env.WB_MOBILE = place ? "1" : "0";
  await studio(
    (project, data) => {
      project.from = "2027-01-04";
      Object.assign(project.rootTasks[0], { owner: "p0", start: "2027-01-29" });
      project.rootTasks[1].name = "卡片交互与错误回退";
      project.rootTasks[2].name = "系统回归测试";
      data.projects.push({
        id: "other",
        name: "巡检项目",
        from: project.from,
        to: project.to,
        marks: [],
        phases: [],
        features: [],
        rootTasks: [
          {
            id: "ext",
            name: "巡检",
            owner: "p2",
            start: "2027-01-29",
            rate: 0.5,
            days: 2,
          },
        ],
      });
    },
    async ({ page, row, dialog, btn, read }) => {
      const start = dialog.getByLabel("批次起点");
      const preview = btn("查看试排");
      const click = (control) => (place ? control.tap() : control.click());
      if (place) {
        await row("b").locator(".studioPick").tap();
        await row("c").locator(".studioPick").tap();
      } else
        await row("b")
          .locator(".studioPick")
          .dragTo(row("c").locator(".studioPick"));
      const candidate = btn("分给周宁");
      await candidate.getByText(/预计 2\/4 完成/).waitFor();
      await click(candidate);
      assert.equal(await start.inputValue(), "2027-01-30");
      const summary = dialog.locator(".studioSummary");
      assert.match(
        await summary.innerText(),
        /1\/30 休息.*首次投入 2\/1.*2\/4/,
      );
      if (process.env.STUDIO_CAPTURE)
        await page.screenshot({
          path:
            "work/studio-first-day-" + (place ? "mobile" : "desktop") + ".png",
        });
      await click(preview);
      const first = row("b").locator(".studioBar.ghost");
      await first.waitFor();
      assert.ok(
        await first.evaluate((el) => {
          const r = el.getBoundingClientRect();
          return el.contains(
            document.elementFromPoint(r.left + 6, r.top + r.height / 2),
          );
        }),
        "查看试排后，首次投入当天的任务条应该可见",
      );
      assert.equal(await start.inputValue(), "2027-01-30");
      await click(btn("撤销"));
      assert.ok(await btn("预览更改").isDisabled(), "查看试排不应增加撤销步骤");
      await click(btn("重做"));
      await click(btn("预览更改"));
      const warning = dialog
        .locator(".studioWarn")
        .filter({ hasText: "未确认落位" });
      assert.match(await warning.innerText(), /2 项/);
      if (process.env.STUDIO_CAPTURE && place)
        await page.screenshot({ path: "work/studio-return-mobile.png" });
      if (place) {
        await click(btn("返回落位"));
        assert.equal(await start.inputValue(), "2027-01-30");
        await click(btn("确认落位"));
        assert.equal(await preview.count(), 0);
        await click(btn("预览更改"));
        assert.equal(await warning.count(), 0);
      }
      assert.equal((await read()).revision, 2);
      await click(btn("确认保存"));
      await dialog.waitFor({ state: "hidden" });
      const { revision, data } = await read();
      assert.equal(revision, 3);
      const { rootTasks, studio: layout } = data.projects[0];
      assert.deepEqual(layout.batches, [["b", "c"]]);
      const tasks = rootTasks.slice(1, 3);
      assert.ok(tasks.every((t) => t.owner === "p2"));
      assert.deepEqual(
        tasks.flatMap((t) => schedule(t, data.calendar).slots),
        place
          ? ["01", "02", "03", "04"].map((d) => ({
              day: "2027-02-" + d,
              load: 0.5,
            }))
          : [],
      );
      if (!place) assert.ok(tasks.every((t) => !t.start));
    },
  );
  await studio(
    (p) => {
      p.rootTasks[0].owner = "p0";
      p.studio = { order: [..."abcd"], batches: [], fixed: [] };
    },
    async ({ page, row, btn, dialog, read, save, rebase, openStudio }) => {
      const field = dialog.getByLabel("批次起点");
      const confirm = btn("确认落位");
      const select = () => row("a").locator(".studioName").click();
      await row("c").locator(".studioRank").press("ArrowDown");
      await select();
      for (const value of ["1999-12-31", "2100-01-01"]) {
        await field.fill(value);
        assert.equal(await field.inputValue(), value);
        assert.equal(await field.getAttribute("aria-invalid"), "true");
        assert.match(
          await dialog.locator(".studioStatus").innerText(),
          /2000-01-01.*2099-12-31/,
        );
        assert.ok(await confirm.isDisabled());
        await field.press("Enter");
        await row("a").locator(".studioOwner").click();
        const candidate = btn("分给周宁");
        await candidate.getByText("可先分人").waitFor();
        assert.doesNotMatch(await candidate.innerText(), /余 |预计|超出 /);
        await page.keyboard.press("Escape");
      }
      await btn("退出沉浸排期").click();
      await btn("保留并退出").click();
      await dialog.waitFor({ state: "hidden" });
      await page.reload();
      await openStudio();
      for (const button of [null, "撤销", "重做"]) {
        if (button) await btn(button).click();
        await select();
        assert.equal(await field.inputValue(), "");
        assert.ok(await confirm.isDisabled());
      }
      const { revision, data } = await read();
      assert.equal(revision, 2);
      assert.equal(data.projects[0].rootTasks[0].start, "");
      data.calendar["2027-01-30"] = true;
      await save(data);
      await rebase();
      await select();
      assert.equal(await field.inputValue(), "");
      assert.ok(await confirm.isDisabled());
      await field.fill("2027-02-03");
      assert.equal(await field.getAttribute("aria-invalid"), null);
      await confirm.click();
      await btn("预览更改").click();
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
      const latest = await read();
      assert.equal(latest.revision, 4);
      assert.equal(latest.data.projects[0].rootTasks[0].start, "2027-02-03");
    },
  );
}
console.log("休息日起点、越界纠正、跨月试排定位、仅分人和返回落位后保存均通过");
