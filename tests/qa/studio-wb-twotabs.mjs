import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
import { schedule } from "../../src/domain/plan.ts";
const fri = "2027-01-29",
  sat = "2027-01-30",
  mon = "2027-02-01";
for (const winner of [0, 1])
  for (const extra of [false, true])
    for (const race of [false, true]) {
      await studio(
        (p, data) => {
          p.from = fri;
          Object.assign(p.rootTasks[0], { owner: "p2", days: 0.91 });
          data.calendar = { [sat]: extra };
          data.projects.push({
            ...p,
            id: "q",
            name: "外部",
            rootTasks: [
              { ...p.rootTasks[0], id: "ext", name: "值守", days: 0.63 },
            ],
          });
        },
        async ({ page, dialog, read, openStudio }) => {
          const latest = await read();
          const wait = page.context().waitForEvent("page", { timeout: 5000 });
          await page.evaluate(() => {
            window.open("about:blank", "_blank", "noopener");
          });
          const other = await wait;
          other.setDefaultTimeout(6000);
          await other.clock.setFixedTime(new Date("2026-12-30T04:00:00Z"));
          const link = new URL(page.url());
          link.searchParams.set("group", latest.id);
          link.searchParams.set("project", "q");
          await other.goto(link.href);
          if (process.env.WB_MOBILE === "1")
            await other
              .getByRole("button", { name: "排期工具", exact: true })
              .tap();
          await other
            .getByRole("button", { name: "沉浸排期", exact: true })
            .click();
          const editors = [page, other].map((tab, index) => {
            const panel = tab.getByRole("dialog", {
              name: "沉浸排期",
              exact: true,
            });
            const task = panel.locator(
              '[data-studio-task="' + (index ? "ext" : "a") + '"]',
            );
            const btn = (name) =>
              panel.getByRole("button", { name, exact: true });
            return { tab, panel, task, btn };
          });
          const statuses = [];
          for (const { tab, task, btn } of editors) {
            tab.on("response", (response) => {
              const req = response.request();
              if (
                req.url().endsWith("/api/plan") &&
                req.method() === "POST" &&
                req.postDataJSON()?.op === "save"
              )
                statuses.push(response.status());
            });
            await task.locator(".studioName").click();
            await btn("确认落位").click();
            await btn("预览更改").click();
          }
          const first = editors[winner],
            second = editors[1 - winner];
          if (race) {
            const { promise: ready, resolve: sent } = Promise.withResolvers(),
              { promise: go, resolve: release } = Promise.withResolvers();
            await second.tab.route("**/api/plan", async (route) => {
              if (route.request().postDataJSON()?.op === "save") {
                sent();
                await go;
              }
              await route.continue();
            });
            await second.btn("确认保存").click();
            await Promise.race([
              ready,
              second.tab.waitForTimeout(2500).then(() => {
                throw Error("未提交");
              }),
            ]);
            await first.btn("确认保存").click();
            await first.panel.waitFor({ state: "hidden" });
            release();
            await second.tab.waitForResponse(
              (r) => r.url().endsWith("/api/plan") && r.status() === 409,
            );
          } else {
            await first.btn("确认保存").click();
            await first.panel.waitFor({ state: "hidden" });
          }
          await second.tab.evaluate(() =>
            window.dispatchEvent(new Event("focus")),
          );
          await second.btn("核对新版本").waitFor();
          console.log({
            winner,
            extra,
            race,
            statuses,
            revision: (await read()).revision,
          });
          await second.btn("核对新版本").click();
          await second.btn("重算并核对").click();
          await second.btn("预览更改").click();
          await second.btn("确认保存").click();
          await second.panel.waitFor({ state: "hidden" });
          await other.close();
          await page.reload();
          await openStudio();
          await dialog.waitFor();
          const saved = await read();
          assert.equal(saved.revision, 4);
          assert.deepEqual(statuses, race ? [200, 409, 200] : [200, 200]);
          const events = saved.data.projects.map(
            (p) => schedule(p.rootTasks[0], saved.data.calendar).slots,
          );
          assert.deepEqual(events[winner], [
            { day: fri, load: winner ? 0.63 : 0.91 },
          ]);
          assert.deepEqual(events[1 - winner], [
            { day: fri, load: winner ? 0.37 : 0.09 },
            { day: extra ? sat : mon, load: 0.54 },
          ]);
        },
      );
    }
