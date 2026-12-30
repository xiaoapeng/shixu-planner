import { studio } from "./studio-wb-fixture.mjs";
import { mock } from "node:test";
import assert from "node:assert/strict";
import { schedule } from "../../src/domain/plan.ts";
const fri = "2027-01-29",
  sat = "2027-01-30",
  mon = "2027-02-01",
  tue = "2027-02-02",
  stamp = Date.parse(fri + "T23:59:52+08:00");
for (const switchDay of [sat, mon, tue])
  for (const deadline of [false, true])
    for (const reload of [false, true]) {
      mock.timers.enable({ apis: ["Date"], now: stamp });
      try {
        await studio(
          (p, data) => {
            p.from = fri;
            data.calendar = { [sat]: true };
            Object.assign(p.rootTasks[0], {
              owner: "p2",
              days: 1.3,
              ...(deadline ? { phaseDeadline: { id: "dev", advance: 0 } } : {}),
            });
            data.projects.push({
              ...p,
              id: "q",
              name: "外部",
              rootTasks: [],
              phases: [
                { id: "dev", name: "研发", date: fri, color: 1 },
                { id: "support", name: "值守", date: "2027-02-03", color: 2 },
              ],
              overheads: [
                {
                  id: "hours",
                  name: "工时",
                  scope: "project",
                  mode: "phases",
                  owner: "p2",
                  rates: { dev: 0.2, support: 0.8 },
                },
              ],
            });
          },
          async ({
            page,
            dialog,
            btn,
            row,
            read,
            save,
            order,
            openStudio,
            rebase,
          }) => {
            await page.clock.setFixedTime(new Date(stamp));
            let pending;
            await page.route("**/api/plan", (route) => {
              const req = route.request();
              if (req.postDataJSON()?.op === "save" && !pending) {
                pending = { url: req.url(), data: req.postDataJSON() };
                return route.abort("failed");
              }
              return route.continue();
            });
            const submit = async () => {
              await btn("预览更改").click();
              await btn("确认保存").click();
            };
            await row("c").locator(".studioRank").press("ArrowDown");
            await submit();
            await dialog.locator("[data-save-pending=true]").waitFor();
            await page.keyboard.press("Escape");
            await row("a").locator(".studioName").click();
            await btn("确认落位").click();
            if (reload) {
              await btn("退出沉浸排期").click();
              await btn("保留并退出").click();
              await page.reload();
              await openStudio();
              await row("a").waitFor();
            }
            const res = await page.request.post(pending.url, {
              headers: { origin: new URL(pending.url).origin, "x-shixu": "1" },
              data: pending.data,
            });
            assert.equal(res.status(), 200);
            await page.evaluate(() => window.dispatchEvent(new Event("focus")));
            await dialog.getByText(/上次提交已保存，请核对后续修改/).waitFor();
            const data = (await read()).data;
            data.projects[1].phases[1].date = switchDay;
            await save(data);
            mock.timers.setTime(stamp + 16000);
            await page.clock.setFixedTime(new Date(Date.now()));
            await page.evaluate(() => window.dispatchEvent(new Event("focus")));
            await dialog
              .locator(".studioFlash")
              .filter({ hasText: /V3.*V4/ })
              .waitFor();
            await rebase();
            const ready = await btn("预览更改").isEnabled();
            console.log({ switchDay, deadline, reload, ready });
            assert.equal(ready, !deadline || switchDay === tue);
            assert.deepEqual(await order(), [..."abdc"]);
            if (!ready) {
              assert.match(await dialog.innerText(), /第 2 步未完成.*阶段截止/);
              await page.keyboard.press("Escape");
              await btn("撤销").click();
              assert.ok(await btn("撤销").isDisabled());
              await rebase();
              assert.ok(await btn("预览更改").isDisabled());
              assert.equal((await read()).revision, 4);
              return;
            }
            await btn("撤销").click();
            assert.ok(await btn("撤销").isDisabled());
            await btn("重做").click();
            await submit();
            await dialog.waitFor({ state: "hidden" });
            await page.reload();
            await openStudio();
            await row("a").waitFor();
            const latest = await read();
            assert.equal(latest.revision, 5);
            assert.deepEqual(latest.data.projects[1], data.projects[1]);
            const plan = schedule(
              latest.data.projects[0].rootTasks[0],
              latest.data.calendar,
            );
            assert.equal(plan.start, sat);
            assert.equal(
              plan.end,
              switchDay === tue
                ? mon
                : switchDay === mon
                  ? "2027-02-03"
                  : "2027-02-08",
            );
            assert.deepEqual(
              plan.slots.map((s) => s.load),
              switchDay === tue
                ? [0.8, 0.5]
                : switchDay === mon
                  ? [0.8, 0.2, 0.2, 0.1]
                  : [0.2, 0.2, 0.2, 0.2, 0.2, 0.2, 0.1],
            );
          },
          fri,
        );
      } finally {
        mock.timers.reset();
      }
    }
