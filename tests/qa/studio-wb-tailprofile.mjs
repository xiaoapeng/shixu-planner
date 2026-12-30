import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
import { schedule } from "../../src/domain/plan.ts";
const thu = "2027-01-28",
  fri = "2027-01-29",
  sat = "2027-01-30",
  mon = "2027-02-01";
for (const reload of [false, true])
  for (const refit of [false, true])
    for (const extra of [true, false])
      await studio(
        (p, data) => {
          p.from = thu;
          Object.assign(p.rootTasks[0], {
            owner: "p2",
            start: thu,
            profile: [0.12, 0.4],
          });
          data.projects.push({
            ...p,
            id: "q",
            name: "外部",
            rootTasks: [
              [fri, 0.63],
              [mon, 0.37],
            ].map(([start, rate], i) => ({
              ...p.rootTasks[1],
              id: "ext" + i,
              start,
              rate,
              days: rate,
              owner: "p2",
            })),
          });
        },
        async ({ row, btn, page, dialog, read, save, openStudio }) => {
          let pending;
          await page.route("**/api/plan", (route) => {
            const q = route.request(),
              data = q.postDataJSON();
            if (!pending && data.op === "save") {
              pending = { data, url: q.url() };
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
          const shift = () =>
            row("a").locator(".studioBar").press("ArrowRight");
          if (refit) {
            await row("a").locator(".studioName").click();
            await dialog.getByLabel("批次起点").fill(fri);
            await btn("按余量重排").click();
          } else await shift();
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
          const refresh = () =>
            page.evaluate(() => window.dispatchEvent(new Event("focus")));
          await refresh();
          await dialog.getByText(/上次提交已保存，请核对后续修改/).waitFor();
          const data = (await read()).data;

          data.projects[0].rootTasks[0].profile = [0.37, 0];
          if (extra) data.calendar[sat] = true;
          await save(data);
          await refresh();
          await dialog
            .locator(".studioFlash")
            .filter({ hasText: /V3.*V4/ })
            .waitFor();
          const review = async () => {
            await btn("核对新版本").click();
            await btn("重算并核对").click();
          };
          await review();
          const saved = await read();
          assert.equal(saved.revision, 4);

          console.log({
            reload,
            refit,
            extra,
            status: (await dialog.innerText())
              .split("\n")
              .filter((x) => /未完成|后续草稿|没有待保存/.test(x)),
          });
          if (refit) {
            assert.match(await dialog.innerText(), /第 2 步未完成.*逐日投入/);
            await page.keyboard.press("Escape");
            await btn("撤销").click();
            assert.ok(await btn("撤销").isDisabled());
            await review();
            await shift();
          } else {
            await btn("撤销").click();
            assert.ok(await btn("撤销").isDisabled());
            await btn("重做").click();
          }
          await submit();
          await dialog.waitFor({ state: "hidden" });
          await page.reload();
          await openStudio();
          await row("a").waitFor();
          const latest = await read();
          assert.equal(latest.revision, 5);
          const expected = saved.data;
          expected.projects[0].rootTasks[0].start = fri;
          assert.deepEqual(latest.data, expected);
          assert.deepEqual(
            schedule(latest.data.projects[0].rootTasks[0], latest.data.calendar)
              .slots,
            [
              { day: fri, load: 0.37 },
              { day: extra ? mon : "2027-02-02", load: 0.63 },
            ],
          );
        },
      );
