import assert from "node:assert/strict";
import { mock } from "node:test";
import { studio } from "./studio-wb-fixture.mjs";
import { schedule } from "../../src/domain/plan.ts";

const leap = "2028-02-29",
  march = "2028-03-01",
  thu = "2028-03-02",
  fri = "2028-03-03";
const time = Date.parse(leap + "T23:59:50+08:00");
for (const holiday of [false, true])
  for (const reload of ["none", "before", "after"]) {
    mock.timers.enable({ apis: ["Date"], now: time });
    try {
      await studio(
        (p, data) => {
          p.from = leap;
          p.to = "2028-03-31";
          Object.assign(p.rootTasks[0], { owner: "p2", days: 0.91 });
          data.calendar = { [march]: !holiday };
          data.projects.push({
            ...p,
            id: "q",
            name: "外部",
            rootTasks: [
              { ...p.rootTasks[0], id: "ext", name: "值守", days: 1.26 },
            ],
          });
        },
        async ({ page, dialog, btn, row, read, openStudio }) => {
          const wait = page.context().waitForEvent("page");
          await page.evaluate(() =>
            window.open("about:blank", "_blank", "noopener"),
          );
          const other = await wait;
          other.setDefaultTimeout(7000);
          const link = new URL(page.url());
          link.searchParams.set("project", "q");
          await other.goto(link.href);
          const external = (name) =>
            other.getByRole("button", { name, exact: true });
          if (process.env.WB_MOBILE === "1") await external("排期工具").tap();
          await external("沉浸排期").click();
          await row("a").locator(".studioName").click();
          await btn("确认落位").click();
          if (reload !== "none") {
            await btn("退出沉浸排期").click();
            await btn("保留并退出").click();
            if (reload === "before") {
              await page.reload();
              await openStudio();
              await row("a").waitFor();
              assert.ok(await btn("预览更改").isEnabled());
            }
          } else await btn("预览更改").click();
          await other.locator('[data-studio-task="ext"] .studioName').click();
          for (const name of ["确认落位", "预览更改", "确认保存"])
            await external(name).click();
          await other
            .getByRole("dialog", { name: "沉浸排期", exact: true })
            .waitFor({ state: "hidden" });
          const before = await read();
          assert.equal(before.revision, 3);
          await other.close();
          mock.timers.setTime(time + 20000);
          await page.clock.setFixedTime(new Date(Date.now()));
          if (reload === "after") {
            await page.reload();
            await openStudio();
            await row("a").waitFor();
            assert.ok(await btn("预览更改").isDisabled());
            assert.ok(await btn("撤销").isDisabled());
            await row("a").locator(".studioName").click();
            await btn("确认落位").click();
          } else {
            await page.evaluate(() => window.dispatchEvent(new Event("focus")));
            if (await btn("确认保存").isVisible())
              await page.keyboard.press("Escape");
          }
          if (reload !== "after") {
            await btn("核对新版本").click();
            await btn("重算并核对").click();
          }
          console.log({
            holiday,
            reload,
            notice: await dialog.locator(".studioFlash").allTextContents(),
          });
          await btn("预览更改").click();
          await btn("确认保存").click();
          await dialog.waitFor({ state: "hidden" });
          await page.reload();
          await openStudio();
          await row("a").waitFor();
          const after = await read();
          assert.equal(after.revision, 4);
          assert.deepEqual(after.data.projects[1], before.data.projects[1]);
          const events = after.data.projects.map(
            (p) => schedule(p.rootTasks[0], after.data.calendar).slots,
          );
          console.log(events);
          const first = holiday ? thu : march;
          assert.deepEqual(events, [
            [
              { day: first, load: 0.74 },
              { day: holiday ? fri : thu, load: 0.17 },
            ],
            [
              { day: leap, load: 1 },
              { day: first, load: 0.26 },
            ],
          ]);
        },
        leap,
      );
    } finally {
      mock.timers.reset();
    }
  }
