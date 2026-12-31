import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const steps = Number(process.env.STUDIO_LIMIT_STEPS || 31);
const typed = process.env.STUDIO_LIMIT_EMPTY ? "" : "2027-02-16";
for (const kind of ["split", "merge", "assign", "release", "fix"]) {
  await studio(
    (p) => {
      p.from = "2027-01-04";
      p.rootTasks[0].owner = p.rootTasks[1].owner = "p0";
      p.rootTasks.push({
        ...p.rootTasks[2],
        id: "e",
        name: "后续",
        owner: "p2",
        start: "2027-01-29",
      });
      p.studio = {
        order: [..."abcde"],
        batches: kind === "split" ? [["a", "b"], ["e"]] : [["a"], ["b"], ["e"]],
        fixed: [],
      };
    },
    async ({
      row,
      btn,
      dialog,
      read,
      save,
      rebase,
      page,
      openStudio,
      order,
    }) => {
      const choose = (id) => row(id).locator(".studioName").click();
      const field = dialog.getByLabel("批次起点");
      const reopen = async () => {
        await btn("退出沉浸排期").click();
        await btn("保留并退出").click();
        await dialog.waitFor({ state: "hidden" });
        await page.reload();
        await openStudio();
        await row("e").waitFor();
      };
      const rank = (direction) =>
        row("c")
          .locator(".studioRank")
          .press("Arrow" + direction);
      if (steps % 2) await rank("Down");
      if (kind === "merge") {
        await choose("a");
        await field.fill(typed);
      }
      await choose("b");
      await field.fill(typed);
      if (kind === "assign") {
        await row("b").locator(".studioOwner").click();
        await btn("分给周宁").click();
      } else {
        await btn(kind === "split" ? "管理批次" : "单项操作").click();
        if (kind === "release")
          await btn("清除本项日期与人选，保留依赖").click();
        if (kind === "fix") {
          await btn("将本项设为固定投入").click();
          await dialog.getByLabel("固定开始日期").fill("2027-01-29");
          await dialog.getByLabel("固定结束日期").fill("2027-02-03");
          await btn("应用固定投入").click();
        }
        if (kind === "split") await btn("解散").click();
        if (kind === "merge") await btn("和上方任务合并，共 2 项").click();
      }
      for (let i = 0; i < steps; i++)
        await rank((i + steps) % 2 ? "Up" : "Down");
      assert.deepEqual(await order(), [..."abcde"]);
      await choose("e");
      await field.fill("2027-02-05");
      await btn("整体平移").click();
      await reopen();
      const data = (await read()).data;
      data.calendar["2027-01-30"] = true;
      await save(data);
      await rebase();
      await reopen();
      await choose("e");
      assert.equal(await field.inputValue(), "2027-02-05");
      await btn("撤销").click();
      await choose("e");
      assert.equal(await field.inputValue(), "2027-01-29");
      const more = await btn("撤销").isEnabled();
      console.log({ kind, steps, typed, more });
      assert.equal(more, steps < 29, kind);
      if (more) {
        await btn("撤销").click();
        await choose("b");
        assert.equal(await field.inputValue(), typed, kind);
        assert.equal(await btn("确认落位").isEnabled(), !!typed);
      } else {
        await btn("重做").click();
        await choose("e");
        assert.equal(await field.inputValue(), "2027-02-05");
        await btn("预览更改").click();
        await btn("确认保存").click();
        await dialog.waitFor({ state: "hidden" });
        const latest = await read(),
          p = latest.data.projects[0];
        assert.equal(latest.revision, 4);
        assert.equal(p.rootTasks[4].start, "2027-02-05");
        assert.deepEqual(p.studio.order, [..."abcde"]);
        if (kind === "fix")
          assert.deepEqual(p.studio.fixed, [
            { id: "b", from: "2027-01-29", to: "2027-02-03", rate: 0.1 },
          ]);
        if (kind === "assign" || kind === "release")
          assert.equal(p.rootTasks[1].owner, kind === "release" ? "" : "p2");
        if (kind === "merge" || kind === "split")
          assert.deepEqual(
            p.studio.batches,
            kind === "merge" ? [["a", "b"]] : [],
          );
      }
    },
  );
}
