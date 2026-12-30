import assert from "node:assert/strict";
import { mock } from "node:test";
import { studio } from "./studio-wb-fixture.mjs";
const stamp = Date.parse("2026-12-30T23:59:50+08:00");
const failures = [];
for (const reload of [true, false])
  for (const offline of [false, true]) {
    mock.timers.enable({ apis: ["Date"], now: stamp });
    try {
      await studio(
        (p, data) => {
          p.from = "2027-01-04";
          p.rootTasks[0].owner = "p2";
          data.projects.push({
            ...p,
            id: "q",
            name: "外部",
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
          let sent = false,
            block = false,
            cross = false;
          const operations = [];
          await page.route("**/api/plan", (route) => {
            const data = route.request().postDataJSON();
            if (cross) operations.push([data.op, data.studioDay, block]);
            if (data.op === "save" && !sent) {
              sent = true;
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
          if (reload) {
            await btn("退出沉浸排期").click();
            await btn("保留并退出").click();
            await page.reload();
            await openStudio();
            await row("a").waitFor();
          }
          assert.equal((await read()).revision, 2);
          block = offline;
          cross = true;
          mock.timers.setTime(stamp + 20000);
          await page.clock.setFixedTime(new Date(Date.now()));
          const check = async () => {
            await page.evaluate(() => window.dispatchEvent(new Event("focus")));
            if (await btn("重算并核对").isVisible())
              await page.keyboard.press("Escape");
            await btn("核对新版本").click();
            await btn("重算并核对").click();
            await dialog
              .locator("[aria-busy=true]")
              .first()
              .waitFor({ state: "hidden" });
          };
          await check();
          if (offline) {
            const warning = await dialog.innerText();
            console.log({
              reload,
              offline,
              operations,
              status: warning
                .split("\n")
                .filter((x) => /待核对|尚未确认|未确认|重算|无法/.test(x))
                .slice(-4),
            });
            if (!/待核对|尚未确认|未确认|无法/.test(warning))
              failures.push({ reload, offline });
            assert.equal((await read()).revision, 2);
            block = false;
            if (await btn("核对新版本").isVisible()) await check();
          }
          await btn("预览更改").click();
          await btn("确认保存").click();
          await dialog.waitFor({ state: "hidden" });
          console.log({ reload, offline, operations });
          const latest = await read();
          assert.equal(latest.revision, 3);
          assert.equal(latest.data.projects[0].rootTasks[0].profile[0], 0.65);
          const attempted = operations.filter((x) => x[0] === "save");
          assert.deepEqual(attempted, [["save", "2026-12-31", false]]);
          if (
            !operations
              .slice(0, operations.indexOf(attempted[0]))
              .some((x) => x[0] === "read" && !x[2])
          )
            failures.push({ reload, offline, operations });
        },
      );
    } finally {
      mock.timers.reset();
    }
  }
assert.deepEqual(failures, []);
