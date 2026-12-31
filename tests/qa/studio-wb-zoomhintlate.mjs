import { studio } from "./studio-wb-fixture.mjs";
import { mock } from "node:test";
import assert from "node:assert/strict";

const stamp = Date.parse("2027-01-14T23:59:50+08:00");
const failures = [];
const ruler = process.env.STUDIO_HINT_RULER;
const original = process.env.STUDIO_HINT_SCHEDULED === "1" ? "2027-01-21" : "";
const requested = process.env.STUDIO_HINT_CLEAR === "1" ? "" : "2027-02-16";
for (const crossDay of [false, true])
  for (const extraCommand of [true, false]) {
    mock.timers.enable({ apis: ["Date"], now: stamp });
    try {
      await studio(
        (p) => {
          p.rootTasks[0].owner = "p2";
          p.rootTasks[1].owner = "p0";
          p.rootTasks[1].start = original;
          p.studio = { order: [..."abcd"], fixed: [], batches: [["a"], ["b"]] };
        },
        async ({ page, dialog, row, btn, read, openStudio }) => {
          await page.clock.setFixedTime(new Date(stamp));
          let pending,
            block = false;
          await page.route("**/api/plan", (route) => {
            const body = route.request().postDataJSON();
            if (body.op === "save" && !pending) {
              pending = { url: route.request().url(), data: body };
              return route.abort("failed");
            }
            return block ? route.abort("failed") : route.continue();
          });
          const field = dialog.getByLabel("批次起点");
          await row("a").locator(".studioName").click();
          await field.fill("2027-01-18");
          await btn("确认落位").click();
          await btn("预览更改").click();
          await btn("确认保存").click();
          await dialog.locator("[data-save-pending=true]").waitFor();
          await page.keyboard.press("Escape");
          if (extraCommand)
            await row("c").locator(".studioRank").press("ArrowDown");
          await row("b").locator(".studioName").click();
          if (ruler) {
            await btn("下月").click();
            const day = dialog.locator('[data-studio-day="2027-02-16"]');
            await day.evaluate((e) =>
              e.scrollIntoView({ block: "nearest", inline: "center" }),
            );
            if (ruler === "keyboard") await day.press("Enter");
            else if (process.env.WB_MOBILE === "1") await day.tap();
            else await day.click();
            assert.equal(await field.inputValue(), "2027-02-16");
            if (!requested) await field.fill("");
          } else await field.fill(requested);
          assert.equal(await field.inputValue(), requested);
          block = true;
          const res = await page.request.post(pending.url, {
            headers: { origin: new URL(pending.url).origin, "x-shixu": "1" },
            data: pending.data,
          });
          assert.equal(res.status(), 200);
          assert.equal((await read()).revision, 3);
          if (crossDay) {
            mock.timers.setTime(stamp + 20000);
            await page.clock.setFixedTime(new Date(Date.now()));
          }
          block = false;
          await page.evaluate(() => window.dispatchEvent(new Event("focus")));
          await page.waitForFunction(
            () =>
              !document.querySelector(".planningStudio[open]") ||
              document
                .querySelector(".studioFlash")
                ?.innerText.includes("上次提交已保存"),
          );
          const remained = await dialog.isVisible();
          if (remained) {
            await btn("核对新版本").click();
            await btn("重算并核对").click();
          } else {
            await openStudio();
            await row("b").locator(".studioName").click();
          }
          const after = await field.inputValue();
          const beforeSave = (await read()).data.projects[0].rootTasks.map(
            (t) => t.start,
          );
          console.log({ extraCommand, crossDay, remained, after, beforeSave });
          assert.deepEqual(beforeSave, ["2027-01-18", original, "", ""]);
          if (!requested && remained)
            assert.ok(
              await btn(original ? "整体平移" : "确认落位").isDisabled(),
            );
          if (requested && ruler && remained && after === requested) {
            await btn(original ? "整体平移" : "确认落位").click();
            await btn("预览更改").click();
            await btn("确认保存").click();
            await dialog.waitFor({ state: "hidden" });
            const saved = await read();
            assert.equal(saved.revision, 4);
            assert.deepEqual(
              saved.data.projects[0].rootTasks.map((t) => t.start),
              ["2027-01-18", requested, "", ""],
            );
            assert.deepEqual(saved.data.projects[0].studio.order, [
              ...(extraCommand ? "abdc" : "abcd"),
            ]);
          }
          if (!remained || after !== requested)
            failures.push({ extraCommand, crossDay, remained, after });
        },
        "2027-01-14",
      );
    } finally {
      mock.timers.reset();
    }
  }
assert.deepEqual(failures, []);
