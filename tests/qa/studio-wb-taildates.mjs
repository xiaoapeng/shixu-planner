import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
import { schedule } from "../../src/domain/plan.ts";
const cancel = !!process.env.STUDIO_TAIL_CANCEL;
const hints = cancel || !!process.env.STUDIO_TAIL_HINTS;
for (const winner of [0, 1, 2])
  for (const reload of [true, false])
    await studio(
      (p, data) => {
        p.from = "2027-01-04";
        if (hints) p.rootTasks[1].owner = "p0";
        if (cancel) {
          p.rootTasks[0].owner = "p2";
          p.studio = { order: [..."abcd"], batches: [["a"], ["b"]], fixed: [] };
        }
        p.rootTasks[0].days = 1.17;
        p.rootTasks[2].days = 0.89;
        data.projects.push({
          ...p,
          id: "q",
          name: "外部",
          studio: undefined,
          rootTasks: [
            {
              ...p.rootTasks[3],
              id: "ext",
              owner: "p2",
              start: "2027-01-29",
              days: 0.89,
              profile: [0.62, 0.27],
            },
          ],
        });
      },
      async ({ page, dialog, row, btn, read, rebase, openStudio }) => {
        const before = await read();
        const pending = [];
        await page.route("**/api/plan", (route) => {
          const request = route.request(),
            data = request.postDataJSON();
          if (data.op !== "save" || pending.length === 3)
            return route.continue();
          pending.push({ url: request.url(), data });
          return route.abort("failed");
        });
        if (!cancel) {
          await row("a").locator(".studioPick").click();
          await btn("分给周宁").click();
        }
        for (const [i, date] of [
          "2027-01-29",
          "2027-02-01",
          "2027-02-02",
        ].entries()) {
          await row("a").locator(".studioName").click();
          await dialog.getByLabel("批次起点").fill(date);
          await btn("确认落位").click();
          await btn("预览更改").click();
          await btn("确认保存").click();
          await dialog.locator(".studioPanelBody .studioWarn").waitFor();
          await page.keyboard.press("Escape");
          assert.equal(pending.length, i + 1);
          await btn("撤销").click();
          if (cancel) {
            await row("c").locator(".studioRank").press("ArrowDown");
            await row("c").locator(".studioRank").press("ArrowUp");
            await row("b").locator(".studioName").click();
            await dialog.getByLabel("批次起点").fill("2027-02-15");
            assert.match(await dialog.innerText(), /保存待核对/);
          }
          await btn("退出沉浸排期").click();
          await btn("保留并退出").click();
          if (reload) await page.reload();
          await openStudio();
          await row("a").waitFor();
          if (cancel) {
            await row("b").locator(".studioName").click();
            assert.equal(
              await dialog.getByLabel("批次起点").inputValue(),
              "2027-02-15",
            );
          }
          assert.match(await dialog.innerText(), /保存待核对/);
        }
        assert.equal(pending.length, 3);
        await row("c").locator(".studioPick").click();
        await btn("分给周宁").click();
        await row("c").locator(".studioName").click();
        await dialog.getByLabel("批次起点").fill("2027-01-29");
        await btn("确认落位").click();
        const typed = winner === 1 ? "" : "2027-02-16";
        const reselect = async () => {
          await row("b").locator(".studioName").click();
          assert.equal(await dialog.getByLabel("批次起点").inputValue(), typed);
          assert.equal(await btn("确认落位").isEnabled(), !!typed);
        };
        if (hints) {
          await row("b").locator(".studioName").click();
          await dialog.getByLabel("批次起点").fill(typed);
          await btn("下月").click();
          await btn("退出沉浸排期").click();
          await btn("保留并退出").click();
          await dialog.waitFor({ state: "hidden" });
          if (reload) await page.reload();
          await openStudio();
          await reselect();
        }
        const post = ({ url, data }) =>
          page.request.post(url, {
            headers: { origin: new URL(url).origin, "x-shixu": "1" },
            data,
          });
        assert.equal((await post(pending[winner])).status(), 200);
        const result = await read();
        assert.equal(result.revision, before.revision + 1);
        assert.deepEqual(result.data.projects[1], before.data.projects[1]);
        const slots = schedule(
          result.data.projects[0].rootTasks[0],
          result.data.calendar,
        ).slots;
        const shape = (slots) => slots.map((s) => [s.day, s.load]);
        const [fri, mon, tue, wed] = [
          "2027-01-29",
          "2027-02-01",
          "2027-02-02",
          "2027-02-03",
        ];
        assert.deepEqual(
          shape(slots),
          [
            [
              [fri, 0.38],
              [mon, 0.73],
              [tue, 0.06],
            ],
            [
              [mon, 0.73],
              [tue, 0.44],
            ],
            [
              [tue, 1],
              [wed, 0.17],
            ],
          ][winner],
        );
        await rebase();
        assert.match(await dialog.innerText(), /已写入计划/);
        await btn("保留已保存的操作并重算").click();
        if (hints) {
          await reselect();
          await btn("撤销").click();
          await reselect();
          await btn("重做").click();
          await reselect();
          if (typed) await btn("确认落位").click();
        }
        await btn("预览更改").click();
        await btn("确认保存").click();
        await dialog.waitFor({ state: "hidden" });
        await page.reload();
        await openStudio();
        await row("c").waitFor();
        const latest = await read(),
          [a, , c] = latest.data.projects[0].rootTasks;
        assert.equal(latest.revision, result.revision + 1);
        if (hints)
          assert.equal(latest.data.projects[0].rootTasks[1].start, typed);
        assert.deepEqual(a, result.data.projects[0].rootTasks[0]);
        assert.deepEqual(latest.data.projects[1], before.data.projects[1]);
        const actual = shape(schedule(c, latest.data.calendar).timeline);
        console.log({ winner, reload, actual });
        assert.deepEqual(
          actual,
          [
            [[tue, 0.89]],
            [
              [fri, 0.38],
              [mon, 0],
              [tue, 0.51],
            ],
            [
              [fri, 0.38],
              [mon, 0.51],
            ],
          ][winner],
        );
      },
    );
