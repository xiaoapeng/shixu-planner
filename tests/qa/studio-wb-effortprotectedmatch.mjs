import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const checks = {
  locked: /锁定/,
  actual: /已完成/,
  freeze: /冻结/,
  fixed: /固定投入/,
  past: /历史投入/,
};
for (const branch of process.env.STUDIO_MATCH_EXTRA === "1"
  ? ["fixed", "past"]
  : ["locked", "actual", "freeze", "pause", "calendar"]) {
  await studio(
    (p, data) => {
      Object.assign(p.rootTasks[0], {
        owner: "p2",
        start: "2027-01-04",
        profile: [0, 0.2, 0.45, 0.35],
      });
      if (branch === "fixed" || branch === "past") {
        delete p.rootTasks[0].profile;
        if (branch === "fixed")
          Object.assign(p.rootTasks[0], { start: "2027-01-05", rate: 0.6 });
        else data.calendar["2027-01-04"] = false;
      }
      p.studio = { order: [..."abcd"], batches: [], fixed: [] };
    },
    async ({ row, btn, dialog, read, save, rebase }) => {
      await row("a").locator(".studioName").click();
      await btn("单项操作").click();
      await btn("改工作量").click();
      await dialog
        .getByRole("spinbutton", { name: /工作量（人日）/ })
        .fill("1.2");
      await btn("应用").click();
      await row("c").locator(".studioRank").press("ArrowDown");
      const { data } = await read();
      const p = data.projects[0],
        a = p.rootTasks[0];
      a.days = 1.2;
      if (branch === "locked") a.locked = true;
      else if (branch === "actual") a.actual = "2027-01-05";
      else if (branch === "fixed")
        p.studio.fixed = [
          { id: "a", from: "2027-01-05", to: "2027-01-06", rate: 0.6 },
        ];
      else if (branch === "past") delete data.calendar["2027-01-04"];
      else p.freezeUntil = branch === "pause" ? "2027-01-04" : "2027-01-05";
      if (branch === "calendar") data.calendar["2027-01-05"] = false;
      await save(data);
      await rebase();
      const warning = (
        await dialog.locator(".studioPanel.rebase [role=alert]").allInnerTexts()
      ).join(" ");
      console.log({ branch, warning });
      const before = await read();
      assert.deepEqual(before.data, data);
      assert.equal(before.revision, 3);
      if (checks[branch]) {
        assert.match(warning, /第 1 步未完成/);
        assert.match(warning, checks[branch]);
        return;
      }
      assert.equal(warning, "");
      await btn("撤销").click();
      assert.ok(await btn("撤销").isDisabled());
      assert.ok(await btn("预览更改").isDisabled());
      await btn("重做").click();
      await btn("预览更改").click();
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
      const latest = await read();
      p.studio.order = [..."abdc"];
      assert.deepEqual(latest.data, data);
      assert.equal(latest.revision, 4);
    },
    "2027-01-05",
  );
}
