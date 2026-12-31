import assert from "node:assert/strict";
import { mock } from "node:test";
import { studio } from "../qa/studio-wb-fixture.mjs";

const day = "2027-01-04";
const before = Date.parse(day + "T23:59:40+08:00");
for (const risk of [false, true]) {
  const title = risk ? "交付风险" : "自动排期";
  for (const scenario of ["同日", "跨日", "后续编辑", "其他请求", "后续版本"]) {
    mock.timers.enable({ apis: ["Date"], now: before });
    try {
      await studio(
        (project) => {
          project.rootTasks = project.rootTasks.slice(0, 2);
          if (risk) {
            const [a, b] = project.rootTasks;
            Object.assign(a, { owner: "p1", start: day, rate: 0.5 });
            Object.assign(b, {
              owner: "p2",
              start: "2027-01-06",
              predecessors: [{ id: a.id, lag: 0 }],
            });
          }
        },
        async ({ btn, page, read, save }) => {
          await btn("退出沉浸排期").click();
          await page.locator('button[aria-label="排期工具"]:visible').click();
          await btn(risk ? "查看风险" : "设置自动排期", page).click();
          const modal = page.getByRole("dialog", { name: title });
          const delay = modal.getByLabel("顺延（工作日）");
          if (risk) {
            await modal.getByLabel("联动范围").selectOption("a");
            await delay.fill("1");
          } else {
            await modal.getByLabel("选择执行项 任务a").check();
            await btn("预览排期", modal).click();
          }
          const initial = await read();
          const writes = [];
          let resume;
          let pause;
          await page.route("**/api/plan", async (route) => {
            const request = route.request();
            const body = request.postDataJSON();
            if (body.op === "save") {
              writes.push({ body, url: request.url() });
              if (writes.length === 1) return route.abort("failed");
            }
            if (pause && ["poll", "read"].includes(body.op)) await pause;
            return route.continue();
          });
          await btn(risk ? "确认顺延 2 项" : "确认排期 1 项", modal).click();
          await modal.getByText(/尚未确认保存/).waitFor();
          assert.deepEqual(await read(), initial);
          if (scenario === "后续编辑" && risk) {
            await delay.fill("2");
          } else if (scenario === "后续编辑") {
            await btn("调整选择", modal).click();
            await modal.getByLabel("最早开始日期").fill("2027-01-18");
            await modal.getByLabel("选择执行项 任务b").check();
            await btn("预览排期", modal).click();
          }

          // Hold background reads so the first observed revision is deterministic.
          pause = new Promise((resolve) => {
            resume = resolve;
          });
          const { body, url } = writes[0];
          const data =
            scenario === "其他请求"
              ? { ...body, writeId: crypto.randomUUID() }
              : body;
          try {
            assert.equal(data.studioDay, day);
            const response = await page.request.post(url, {
              data,
              headers: { origin: new URL(url).origin, "x-shixu": "1" },
            });
            assert.equal(response.status(), 200);
            const committed = await read();
            assert.equal(committed.revision, 3);
            assert.equal(committed.confirmedWrite, data.writeId);
            const [a, b] = committed.data.projects[0].rootTasks;
            assert.equal(a.start, risk ? "2027-01-05" : day);
            if (risk) assert.equal(b.start, "2027-01-07");
            if (scenario === "后续版本") {
              committed.data.projects[0].name += "新版";
              await save(committed.data);
            }
            if (scenario === "跨日") {
              mock.timers.setTime(before + 23000);
              await page.clock.setFixedTime(new Date(Date.now()));
            }
          } finally {
            pause = undefined;
            resume();
          }
          await page.evaluate(() => window.dispatchEvent(new Event("focus")));
          const match = scenario !== "其他请求" && scenario !== "后续版本";
          const toast = page.locator(".toast");
          if (match)
            await toast.filter({ hasText: "上次修改已保存" }).waitFor();
          if (!match || scenario === "后续编辑") {
            const recalc = btn("重新计算", modal);
            await recalc.waitFor();
            if (!match) {
              await modal.getByText(/工作组已更新/).waitFor();
            } else if (risk) {
              await modal.getByText(/上次顺延已保存/).waitFor();
              assert.equal(await delay.inputValue(), "2");
              assert.ok(await btn("确认顺延 2 项", modal).isDisabled());
              await recalc.press("Enter");
              assert.ok(await btn("确认顺延 2 项", modal).isEnabled());
              assert.ok(
                await modal
                  .locator(".riskOverview")
                  .evaluate((el) => el === document.activeElement),
              );
              assert.equal(await delay.inputValue(), "2");
              await modal.getByText(/上次顺延已保存/).waitFor();
            } else {
              await recalc.click();
              assert.equal(
                await modal.getByLabel("最早开始日期").inputValue(),
                "2027-01-18",
              );
              assert.ok(await modal.getByLabel("选择执行项 任务b").isChecked());
            }
            await btn("关闭", risk ? modal.locator("footer") : modal).click();
          }
          await modal.waitFor({ state: "hidden" });
          assert.equal(writes.length, 1);
          const current = await read();
          assert.equal(current.revision, scenario === "后续版本" ? 4 : 3);
          if (!match) {
            assert.equal(await btn("撤销", page).count(), 0);
            await page.keyboard.press("Control+z");
            assert.deepEqual(await read(), current);
            assert.equal(writes.length, 1);
            return;
          }
          await page.keyboard.press("Control+z");
          await toast.filter({ hasText: /撤销上次修改.*已保存/ }).waitFor();
          const undone = await read();
          assert.equal(undone.revision, 4);
          assert.deepEqual(undone.data, initial.data);
          assert.equal(writes.length, 2);
          if (scenario === "跨日") {
            await btn("重做", page).click();
            await toast.filter({ hasText: /无法重做/ }).waitFor();
            assert.equal(writes.length, 2);
            assert.deepEqual(await read(), undone);
          }
        },
        day,
      );
      console.log(title + "迟到回执 · " + scenario + "通过");
    } finally {
      mock.timers.reset();
    }
  }
}
