import assert from "node:assert/strict";
import { mock } from "node:test";
import { studio } from "../qa/studio-wb-fixture.mjs";

const before = Date.parse("2027-01-04T23:59:40+08:00");
for (const crossMidnight of [false, true]) {
  mock.timers.enable({ apis: ["Date"], now: before });
  try {
    await studio(
      (project) => {
        project.rootTasks = project.rootTasks.slice(0, 1);
      },
      async ({ btn, page, read }) => {
        await page.clock.setFixedTime(new Date(before));
        await btn("退出沉浸排期").click();
        await page.locator('button[aria-label="排期工具"]:visible').click();
        await btn("设置自动排期", page).click();
        const modal = page.getByRole("dialog", { name: "自动排期" });
        await btn("全选执行项", modal).click();
        await btn("预览排期", modal).click();
        const preview = modal.locator('[data-auto-task="a"]');
        assert.match(await preview.innerText(), /2027-01-04/);
        const confirm = btn("确认排期 1 项", modal);
        const initial = await read();
        let writes = 0;
        await page.route("**/api/plan", async (route) => {
          if (route.request().postDataJSON()?.op === "save" && ++writes === 1) {
            // 请求已离开页面，再推进浏览器和服务端的北京时间。
            mock.timers.setTime(before + (crossMidnight ? 23000 : 3000));
            await page.clock.setFixedTime(new Date(Date.now()));
          }
          await route.continue();
        });
        async function submit() {
          const reply = page.waitForResponse(
            (r) =>
              r.url().endsWith("/api/plan") &&
              r.request().postDataJSON()?.op === "save",
          );
          await confirm.click();
          const response = await reply;
          await response.finished();
          return response.status();
        }
        if (crossMidnight) {
          const status = await submit();
          const rejected = await read();
          assert.equal(
            rejected.revision,
            initial.revision,
            "跨日请求不能写入旧日期",
          );
          assert.deepEqual(rejected.data, initial.data);
          assert.equal(status, 409);
          const recalc = btn("重新计算", modal);
          await recalc.waitFor();
          assert.ok(await confirm.isDisabled());
          await recalc.click();
          assert.match(await preview.innerText(), /2027-01-05/);
          assert.equal(writes, 1, "重新计算不得自动提交");
        }
        assert.equal(await submit(), 200);
        await modal.waitFor({ state: "hidden" });
        assert.equal(writes, crossMidnight ? 2 : 1);
        const saved = await read();
        assert.equal(saved.revision, initial.revision + 1);
        const expected = structuredClone(initial.data);
        expected.projects[0].rootTasks[0].start = crossMidnight
          ? "2027-01-05"
          : "2027-01-04";
        assert.deepEqual(saved.data, expected);
      },
      "2027-01-04",
    );
    console.log(
      crossMidnight
        ? "自动排期跨日拒绝旧预览，重新计算并确认后仅写入新开工日"
        : "自动排期同日请求一次保存",
    );
  } finally {
    mock.timers.reset();
  }
}
