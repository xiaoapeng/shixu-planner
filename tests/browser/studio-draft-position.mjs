import assert from "node:assert/strict";
import { studio } from "../qa/studio-wb-fixture.mjs";

for (const index of [12, 190]) {
  await studio(
    (project) => {
      project.rootTasks = Array.from({ length: index + 8 }, (_, n) => ({
        id: n === 0 ? "a" : "t" + n,
        name: n === index ? "车控接口定义" : "任务" + n,
        owner: n === index ? "p2" : "",
        start: n === index ? "2027-01-13" : "",
        days: n === index ? 3 : 1,
        rate: 1,
        ...(n === index + 1 && {
          start: "2027-02-06",
          days: 0,
          ...(index === 12
            ? { mode: "event" }
            : { mode: "wait", waitDays: 2, waitUnit: "calendar" }),
        }),
      }));
    },
    async ({ page, dialog, btn, row, read, openStudio, save, rebase }) => {
      const id = "t" + index;
      const view = dialog.locator(".studioView");
      const date = dialog.getByLabel("批次起点");
      const keep = async () => {
        await btn("退出沉浸排期").click();
        await btn("保留并退出").click();
        await dialog.waitFor({ state: "hidden" });
      };
      const verify = async (revision) => {
        await openStudio();
        await dialog.getByText(/已恢复本标签页的试排草稿/).waitFor();
        assert.equal(
          await dialog
            .locator(".studioName[aria-current=true]")
            .evaluate(
              (el) => el.closest("[data-studio-task]").dataset.studioTask,
            ),
          id,
          "同一草稿重开后选中之前操作的任务",
        );
        await row(id).locator(".studioName:focus").waitFor();
        const visible = await row(id)
          .locator(".studioBar")
          .evaluate((bar) => {
            const grid = bar.closest(".studioView");
            const rect = (selector) =>
              grid.querySelector(selector).getBoundingClientRect();
            const bounds = bar.getBoundingClientRect();
            return (
              bounds.left >= rect(".studioLabelHead").right &&
              bounds.left < grid.getBoundingClientRect().right &&
              bounds.top >= rect(".studioHead").bottom &&
              bounds.bottom <= rect(".studioBalance").top
            );
          });
        assert.ok(visible, "原排期条应同时避开左侧任务栏、表头和底部余量栏");
        assert.equal(
          await dialog.getByLabel("排期月份").inputValue(),
          "2027-02",
        );
        assert.equal(await date.inputValue(), "2027-02-18");
        assert.equal((await read()).revision, revision);
      };
      await view.evaluate((el, n) => (el.scrollTop = n * 58 - 160), index);
      await row(id).locator(".studioRank").click();
      await date.fill("2027-02-18");
      await btn("整体平移").click();
      await keep();
      await verify(2);
      await keep();
      await page.reload();
      await verify(2);
      // Select a different task without editing it. The selection should
      // survive a reopen, and only fall back if that task has disappeared.
      const other = "t" + (index + 1);
      await dialog.getByLabel("休息日", { exact: true }).uncheck();
      await row(other).locator(".studioRank").click();
      await keep();
      if (index === 190) await page.reload();
      await openStudio();
      await row(other)
        .locator(".studioName[aria-current=true]:focus")
        .waitFor();
      assert.ok(await dialog.getByLabel("休息日", { exact: true }).isChecked());
      const bar = row(other).locator(".studioBar");
      assert.match(await bar.getAttribute("title"), /2027-02-06/);
      assert.ok(
        await bar.evaluate((el) => {
          const rect = el.getBoundingClientRect();
          return el.contains(document.elementFromPoint(rect.x + 5, rect.y + 8));
        }),
        "休息日事件和自然日等待应同时恢复行与日期位置",
      );
      const { data } = await read();
      const p = data.projects[0];
      p.rootTasks = p.rootTasks.filter((t) => t.id !== other);
      await save(data);
      await rebase();
      await dialog.getByText("请重新选择任务").waitFor();
      await keep();
      await verify(3);
      await dialog.getByText(/原任务已失效/).waitFor();
      await btn("撤销").click();
      assert.ok(await btn("预览更改").isDisabled());
      assert.equal((await read()).revision, 3);
    },
  );
}
console.log("试排草稿重开、刷新、目标失效后均可定位变更并继续撤销");
