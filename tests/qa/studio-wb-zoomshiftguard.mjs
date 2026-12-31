import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const request = process.env.STUDIO_HINT_CLEAR === "1" ? "" : "2027-02-16";
const fixed = process.env.STUDIO_SHIFT_FIX === "1";
const first = "2027-01-21",
  second = "2027-01-22";
for (const change of ["calendar", "date", "owner", "split", "reverse", "other"])
  await studio(
    (p, data) => {
      p.studio = { order: [..."abcd"], fixed: [], batches: [["a", "b"]] };
      Object.assign(p.rootTasks[0], { owner: "p0", start: first });
      Object.assign(p.rootTasks[1], { owner: "p0", start: second });
      data.projects.push({
        ...p,
        id: "q",
        name: "外部",
        studio: undefined,
        rootTasks: [
          {
            ...p.rootTasks[0],
            id: "ext",
            start: "2027-02-16",
            rate: 0.35,
            days: 0.35,
          },
        ],
      });
    },
    async ({ read, save, row, dialog, btn, rebase }) => {
      await row("c").locator(".studioRank").press("ArrowDown");
      await row("b").locator(".studioName").click();
      const field = dialog.getByLabel("批次起点");
      await field.fill(request);
      await btn("全局").click();
      const rate = dialog.getByLabel("每工作日投入（人日）");
      if (fixed) {
        await btn("管理批次").click();
        await btn("将本项设为固定投入").click();
        await dialog.getByLabel("固定开始日期").fill("2027-01-29");
        await dialog.getByLabel("固定结束日期").fill("2027-02-03");
        await rate.fill("0.23");
      }
      const remote = (await read()).data;
      const p = remote.projects[0];
      if (change === "date") p.rootTasks[1].start = "2027-01-25";
      if (change === "calendar") remote.calendar["2027-02-16"] = false;
      if (change === "other")
        remote.projects[1].rootTasks[0].start = "2027-02-17";
      if (change === "owner")
        p.rootTasks[0].owner = p.rootTasks[1].owner = "p2";
      if (change === "split") p.studio.batches = [["a"], ["b"]];
      if (change === "reverse") {
        p.studio.order = [..."bacd"];
        p.studio.batches = [["b", "a"]];
      }
      await save(remote);
      await rebase();
      if (fixed) {
        const shown = await rate.isVisible();
        console.log({ change, shown });
        assert.equal(shown, ["calendar", "other"].includes(change));
        if (shown) {
          assert.equal(await rate.inputValue(), "0.23");
          assert.equal(
            await dialog.getByLabel("固定开始日期").inputValue(),
            "2027-01-29",
          );
          assert.equal(
            await dialog.getByLabel("固定结束日期").inputValue(),
            "2027-02-03",
          );
          await btn("关闭操作面板").click();
        }
      }
      const after = await field.inputValue();
      const expected = ["calendar", "other"].includes(change)
        ? request
        : change === "split"
          ? second
          : first;
      console.log({ change, request, after, expected });
      assert.equal(after, expected);
      await btn("预览更改").click();
      const shift = request && expected === request;
      assert.equal(await btn("应用改期后预览").count(), shift ? 1 : 0);
      const apply = shift && process.env.STUDIO_SHIFT_APPLY === "1";
      if (apply) {
        await btn("应用改期后预览").click();
        const off = change === "calendar";
        p.rootTasks[0].start = off ? "2027-02-17" : "2027-02-16";
        p.rootTasks[1].start = off ? "2027-02-18" : "2027-02-17";
        assert.equal((await read()).revision, 3);
      }
      await btn(shift && !apply ? "按当前草稿保存" : "确认保存").click();
      await dialog.waitFor({ state: "hidden" });
      const latest = await read();
      assert.equal(latest.revision, 4);
      assert.deepEqual(latest.data.projects[0].rootTasks, p.rootTasks);
      assert.deepEqual(latest.data.projects[1], remote.projects[1]);
      assert.deepEqual(latest.data.projects[0].studio.order, [
        ...p.studio.order.slice(0, 2),
        "d",
        "c",
      ]);
    },
  );
