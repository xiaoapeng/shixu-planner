import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const failed = [];
for (const between of ["release", "place", "assign", "link", "fix", "self"])
  await studio(
    (p) => {
      p.studio = { order: [..."abcd"], batches: [], fixed: [] };
      p.rootTasks[0].owner = "p2";
      if (between === "link")
        Object.assign(p.rootTasks[3], { owner: "p0", start: "2027-01-05" });
      Object.assign(p.rootTasks[2], {
        owner: "p0",
        start: ["link", "release"].includes(between) ? "2027-01-04" : "",
      });
    },
    async ({ row, btn, dialog, read, save, rebase }) => {
      const choose = (id) => row(id).locator(".studioName").click();
      const change = async (days) => {
        await choose("a");
        await btn("单项操作").click();
        await btn("改工作量").click();
        await dialog
          .getByRole("spinbutton", { name: /工作量（人日）/ })
          .fill(String(days));
        await btn("应用").click();
      };
      await change(2);
      if (between === "link") {
        await btn("连依赖").click();
        await choose("c");
        await choose("d");
        if (await btn("结束连线").isVisible()) await btn("结束连线").click();
      } else if (between === "fix") {
        await choose("c");
        await btn("单项操作").click();
        await btn("将本项设为固定投入").click();
        await dialog.getByLabel("固定开始日期").fill("2027-01-29");
        await dialog.getByLabel("固定结束日期").fill("2027-02-02");
        await dialog.getByLabel("每工作日投入（人日）").fill("0.23");
        await btn("应用固定投入").click();
      } else if (between === "self") {
        await choose("a");
        await dialog.getByLabel("批次起点").fill("2027-01-29");
        await btn("确认落位").click();
      } else if (between === "assign") {
        await row("d").locator(".studioPick").click();
        await btn("分给林晓").click();
      } else if (between === "release") {
        await choose("c");
        await btn("单项操作").click();
        await btn("清除本项日期与人选，保留依赖").click();
      } else {
        await choose("c");
        await dialog.getByLabel("批次起点").fill("2027-01-29");
        await btn("确认落位").click();
      }
      await change(3);
      const data = (await read()).data;
      data.projects[0].rootTasks[0].days = 3;
      await save(data);
      await rebase();
      const alert = await dialog
        .locator(".studioPanel.rebase [role=alert]")
        .allInnerTexts();
      console.log({ between, alert });
      if (between === "self") {
        assert.match(alert.join(" "), /第 1 步未完成.*工作量/);
        assert.deepEqual((await read()).data, data);
        return;
      }
      if (alert.length) {
        failed.push(between);
        assert.equal((await read()).revision, 3);
        return;
      }
      await btn("预览更改").click();
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
      const latest = await read();
      assert.equal(latest.revision, 4);
      const [a, , c, d] = latest.data.projects[0].rootTasks;
      assert.deepEqual(a, data.projects[0].rootTasks[0]);
      if (between === "fix")
        assert.deepEqual(latest.data.projects[0].studio.fixed, [
          { id: "c", from: "2027-01-29", to: "2027-02-02", rate: 0.23 },
        ]);
      if (between === "link") assert.equal(d.predecessors[0].id, "c");
      if (between === "release") assert.deepEqual([c.owner, c.start], ["", ""]);
      if (between === "assign") assert.equal(d.owner, "p0");
      if (between === "place") assert.equal(c.start, "2027-01-29");
    },
  );
assert.deepEqual(failed, []);
