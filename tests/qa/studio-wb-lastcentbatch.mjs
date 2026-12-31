import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
import { schedule } from "../../src/domain/plan.ts";
const reverse = process.env.STUDIO_CENT_REVERSE === "1";
const dates = ["2099-12-28", "2099-12-30", "2099-12-31"];
for (const short of [false, true])
  await studio(
    (p, data) => {
      p.from = dates[0];
      p.to = dates[2];
      data.calendar = Object.fromEntries(dates.map((day) => [day, true]));
      data.calendar["2099-12-29"] = false;
      Object.assign(p.rootTasks[0], { owner: "p2", days: 0.16 });
      Object.assign(p.rootTasks[1], { owner: "p2", days: 0.34 });
      data.projects.push({
        ...p,
        id: "q",
        name: "外部",
        rootTasks: [
          {
            ...p.rootTasks[1],
            id: "ext",
            owner: "p2",
            start: dates[0],
            days: 1.5,
            profile: [0.84],
          },
          {
            ...p.rootTasks[1],
            id: "fixed",
            owner: "p2",
            days: 0.99,
            start: dates[2],
            rate: 0.99,
          },
        ],
        studio: {
          order: ["ext", "fixed"],
          batches: [],
          fixed: [{ id: "fixed", from: dates[2], to: dates[2], rate: 0.99 }],
        },
      });
      p.studio = { order: [..."abcd"], batches: [["a", "b"]], fixed: [] };
    },
    async ({ read, save, row, btn, page, openStudio, dialog, rebase }) => {
      if (reverse) await row("a").locator(".studioRank").press("ArrowDown");
      await row("a").locator(".studioName").click();
      await dialog.getByLabel("批次起点").fill(dates[0]);
      await btn("确认落位").click();
      await row("c").locator(".studioRank").press("ArrowDown");
      const { data } = await read(),
        other = data.projects[1].rootTasks[0];
      Object.assign(
        other,
        short
          ? { days: 1.52, profile: [0.85] }
          : { days: 1.51, profile: [0.85] },
      );
      await save(data);
      await rebase();
      const alert = await dialog
        .locator(".studioPanel.rebase [role=alert]")
        .allInnerTexts();
      console.log({ short, alert });
      assert.deepEqual((await read()).data, data);
      if (short) {
        assert.match(
          alert.join(" "),
          reverse
            ? /第 2 步未完成.*任务a.*2099-12-31/
            : /第 1 步未完成.*任务b.*2099-12-31/,
        );
        assert.equal((await read()).revision, 3);
        await page.keyboard.press("Escape");
        Object.assign(other, { days: 1.51, profile: [0.85] });
        await save(data);
        await rebase();
        assert.deepEqual(
          await dialog
            .locator(".studioPanel.rebase [role=alert]")
            .allInnerTexts(),
          [],
        );
        assert.deepEqual((await read()).data, data);
      } else assert.deepEqual(alert, []);
      await btn("退出沉浸排期").click();
      await btn("保留并退出").click();
      await dialog.waitFor({ state: "hidden" });
      await page.reload();
      await openStudio();
      await row("a").waitFor();
      await btn("撤销").click();
      await btn("重做").click();
      await btn("预览更改").click();
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
      const latest = await read();
      assert.equal(latest.revision, short ? 5 : 4);
      assert.deepEqual(latest.data.projects[1], data.projects[1]);
      const p = latest.data.projects[0];
      assert.deepEqual(p.studio.order, reverse ? [..."badc"] : [..."abdc"]);
      assert.deepEqual(p.studio.batches, [reverse ? ["b", "a"] : ["a", "b"]]);
      const slots = schedule(p.rootTasks[0], latest.data.calendar).slots.map(
        (s) => [s.day, s.load],
      );
      console.log({ slots });
      const tail = schedule(p.rootTasks[1], latest.data.calendar).slots.map(
        (s) => [s.day, s.load],
      );
      console.log({ tail });
      if (reverse) {
        assert.deepEqual(slots, [
          [dates[1], 0.15],
          [dates[2], 0.01],
        ]);
        assert.deepEqual(tail, [
          [dates[0], 0.15],
          [dates[1], 0.19],
        ]);
      } else {
        assert.deepEqual(slots, [
          [dates[0], 0.15],
          [dates[1], 0.01],
        ]);
        assert.deepEqual(tail, [
          [dates[1], 0.33],
          [dates[2], 0.01],
        ]);
      }
      await page.reload();
      await openStudio();
      await row("a").waitFor();
      for (const [id, points] of [
        ["a", slots],
        ["b", tail],
      ]) {
        const titles = await row(id)
          .locator(".studioBar span[title]")
          .evaluateAll((nodes) => nodes.map((n) => n.title));
        assert.deepEqual(
          titles,
          points.map(([day, load]) => day + " · " + load + " 人日"),
        );
      }
    },
    "2099-12-27",
  );
