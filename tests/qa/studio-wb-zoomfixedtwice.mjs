import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";

const from = "2027-01-29",
  to = "2027-02-03";
for (const mode of ["retain", "cancel", "replace", "invalid"]) {
  await studio(
    (p) => {
      p.from = "2027-01-04";
      Object.assign(p.rootTasks[1], {
        start: from,
        days: 0.8,
        rate: 0.2,
        owner: "p0",
      });
      p.studio = {
        order: [..."abcd"],
        fixed: [{ id: "b", from, to, rate: 0.2 }],
        batches: [],
      };
    },
    async ({ row, dialog, btn, page, save, rebase, read }) => {
      const enter = async () => {
        await row("b").locator(".studioName").click();
        await btn("编辑固定投入", dialog.locator(".studioOps")).click();
      };
      const fields = [
        "固定投入负责人",
        "固定开始日期",
        "固定结束日期",
        "每工作日投入（人日）",
      ].map((k) => dialog.getByLabel(k));
      const values = () => Promise.all(fields.map((f) => f.inputValue()));
      await btn("全局").click();
      await enter();
      await fields[2].fill("2027-02-04");
      await fields[3].fill("0.23");
      const change = (await read()).data;
      change.calendar["2027-01-30"] = true;
      change.projects[0].rootTasks[1].days = 1;
      await save(change);
      await rebase();
      assert.deepEqual(await values(), ["p0", from, "2027-02-04", "0.23"]);
      assert.match(
        await dialog.locator(".studioForm").innerText(),
        /6 个工作日 × 0.23 = 1.38 人日/,
      );
      await fields[0].selectOption("p2");
      const rate = mode === "invalid" ? "0.267" : "0.26";
      await fields[3].fill(rate);
      if (mode === "cancel") {
        await page.keyboard.press("Escape");
        await fields[0].waitFor({ state: "hidden" });
        await row("c").locator(".studioRank").press("ArrowDown");
      }
      const next = (await read()).data;
      next.calendar["2027-02-01"] = false;
      const p = next.projects[0];
      p.rootTasks[1].days = 0.8;
      if (mode === "replace") {
        p.studio.fixed[0].rate = 0.17;
        Object.assign(p.rootTasks[1], { rate: 0.17, days: 0.68 });
      }
      await save(next);
      await rebase();
      assert.equal((await read()).revision, 4);
      if (mode === "cancel" || mode === "replace") {
        assert.ok(!(await fields[0].isVisible()));
        if (mode === "replace")
          assert.match(await dialog.innerText(), /未套用原固定投入/);
        await enter();
        assert.deepEqual(await values(), [
          "p0",
          from,
          to,
          mode === "replace" ? "0.17" : "0.2",
        ]);
        return;
      }
      assert.deepEqual(await values(), ["p2", from, "2027-02-04", rate]);
      if (mode === "invalid") {
        assert.ok(await btn("应用固定投入").isDisabled());
        await fields[3].fill("0.26");
      }
      assert.match(
        await dialog.locator(".studioForm").innerText(),
        /5 个工作日 × 0.26 = 1.3 人日/,
      );
      await btn("应用固定投入").click();
      await btn("预览更改").click();
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
      const latest = await read(),
        project = latest.data.projects[0];
      assert.equal(latest.revision, 5);
      assert.deepEqual(project.studio.fixed, [
        { id: "b", from, to: "2027-02-04", rate: 0.26 },
      ]);
      assert.equal(project.rootTasks[1].days, 1.3);
      assert.equal(project.rootTasks[1].owner, "p2");
    },
  );
  console.log(mode);
}
