import assert from "node:assert/strict";
import { mock } from "node:test";
import { studio } from "./studio-wb-fixture.mjs";
const stamp = Date.parse("2026-12-30T23:59:50+08:00");

for (const reload of [false, true])
  for (const offline of [true, false]) {
    mock.timers.enable({ apis: ["Date"], now: stamp });
    try {
      await studio(
        (p, data) => {
          p.from = "2027-01-04";
          p.studio = { order: [..."abcd"], fixed: [], batches: [] };
          p.rootTasks[0].owner = "p2";
          data.projects.push({
            ...p,
            id: "q",
            name: "外部",
            studio: undefined,
            rootTasks: [
              {
                ...p.rootTasks[0],
                id: "ext",
                start: p.from,
                days: 0.35,
                rate: 0.35,
              },
            ],
          });
        },
        async ({ page, dialog, row, btn, read, openStudio }) => {
          await page.clock.setFixedTime(new Date(stamp));
          let pending,
            block = false;
          await page.route("**/api/plan", (route) => {
            const req = route.request(),
              data = req.postDataJSON();
            if (data.op === "save" && !pending) {
              pending = { url: req.url(), data };
              return route.abort("failed");
            }
            return block ? route.abort("failed") : route.continue();
          });
          await row("a").locator(".studioName").click();
          await btn("确认落位").click();
          await btn("预览更改").click();
          await btn("确认保存").click();
          await dialog.locator("[data-save-pending=true]").waitFor();
          await page.keyboard.press("Escape");
          await btn("撤销").click();
          assert.ok(await btn("预览更改").isDisabled());
          if (reload) {
            await btn("退出沉浸排期").click();
            await btn("保留并退出").click();
            await page.reload();
            await openStudio();
            await row("a").waitFor();
          }
          block = offline;
          const res = await page.request.post(pending.url, {
            headers: { origin: new URL(pending.url).origin, "x-shixu": "1" },
            data: pending.data,
          });
          assert.equal(res.status(), 200);
          assert.equal((await read()).revision, 3);
          mock.timers.setTime(stamp + 20000);
          await page.clock.setFixedTime(new Date(Date.now()));
          await page.evaluate(() => window.dispatchEvent(new Event("focus")));
          await btn("核对新版本").waitFor();
          if (!offline)
            await dialog.getByText(/上次提交已保存，请核对后续修改/).waitFor();
          await btn("核对新版本").click();
          await btn("重算并核对").click();
          if (offline) {
            await dialog.getByText(/暂时无法核对上次保存/).waitFor();
            await dialog.locator("[data-save-pending=true]").waitFor();
            await btn("退出沉浸排期").click();
            await dialog.getByText(/退出不会撤回已发出的请求/).waitFor();
            await page.keyboard.press("Escape");
            block = false;
            await btn("核对新版本").click();
            await btn("重算并核对").click();
            await dialog.getByText(/上次提交已保存，请核对后续修改/).waitFor();
            await btn("核对新版本").click();
            await btn("重算并核对").click();
          }
          await btn("保留已保存的操作并重算").waitFor();
          const review = await dialog.innerText();
          assert.match(review, /已写入计划/);
          assert.match(review, /第 1 步 · 调整日期 · 任务a/);
          await btn("保留已保存的操作并重算").click();
          assert.ok(await btn("预览更改").isDisabled());
          assert.equal((await read()).revision, 3);
          console.log({ offline, reload });
          assert.equal(
            (await read()).data.projects[0].rootTasks[0].start,
            "2027-01-04",
          );
          if (!offline) assert.match(review, /已写入计划/);
        },
      );
    } finally {
      mock.timers.reset();
    }
  }
