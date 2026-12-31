import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
import { schedule } from "../../src/domain/plan.ts";
const dates = ["2099-12-29", "2099-12-30", "2099-12-31"];
for (const short of [false, true])
  await studio(
    (p, data) => {
      p.from = dates[0];
      p.to = dates[2];
      data.calendar = Object.fromEntries(dates.map((day) => [day, true]));
      Object.assign(p.rootTasks[0], { owner: "p2", days: 0.5 });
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
            days: 2.49,
            profile: [0.84, 0.66, 0.99],
          },
        ],
      });
    },
    async ({ read, save, row, btn, page, openStudio, dialog, rebase }) => {
      await row("a").locator(".studioName").click();
      await dialog.getByLabel("批次起点").fill(dates[0]);
      await btn("确认落位").click();
      await row("c").locator(".studioRank").press("ArrowDown");
      const { data } = await read(),
        other = data.projects[1].rootTasks[0];
      Object.assign(
        other,
        short
          ? { days: 2.51, profile: [0.84, 0.68, 0.99] }
          : { days: 2.5, profile: [0.84, 0.67, 0.99] },
      );
      await save(data);
      await rebase();
      const alert = await dialog
        .locator(".studioPanel.rebase [role=alert]")
        .allInnerTexts();
      console.log({ short, alert });
      assert.deepEqual((await read()).data, data);
      if (short) {
        assert.match(alert.join(" "), /第 1 步未完成.*2099-12-31/);
        assert.equal((await read()).revision, 3);
        await page.keyboard.press("Escape");
        Object.assign(other, { days: 2.5, profile: [0.84, 0.67, 0.99] });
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
      assert.deepEqual(p.studio.order, [..."abdc"]);
      const slots = schedule(p.rootTasks[0], latest.data.calendar).slots.map(
        (s) => [s.day, s.load],
      );
      console.log({ slots });
      assert.deepEqual(
        slots,
        dates.map((d, i) => [d, [0.16, 0.33, 0.01][i]]),
      );
    },
    "2099-12-27",
  );
