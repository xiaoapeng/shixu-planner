import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
import { schedule } from "../../src/domain/plan.ts";
for (const winner of [0, 1])
  for (const reload of [true, false])
    await studio(
      (p, data) => {
        p.from = "2027-01-04";
        p.rootTasks[0].days = 1.17;
        data.projects.push({
          ...p,
          id: "q",
          name: "外部",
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
          if (data.op !== "save") return route.continue();
          pending.push({ url: request.url(), data });
          return route.abort("failed");
        });
        await row("a").locator(".studioPick").click();
        await btn("分给周宁").click();
        for (const [i, date] of ["2027-01-29", "2027-02-12"].entries()) {
          await row("a").locator(".studioName").click();
          await dialog.getByLabel("批次起点").fill(date);
          await btn("确认落位").click();
          await btn("预览更改").click();
          await btn("确认保存").click();
          await dialog.locator(".studioPanelBody .studioWarn").waitFor();
          await page.keyboard.press("Escape");
          if (i === 0) await btn("撤销").click();
          await btn("退出沉浸排期").click();
          await btn("保留并退出").click();
          if (reload) await page.reload();
          await openStudio();
          await row("a").waitFor();
          assert.match(await dialog.innerText(), /保存待核对/);
        }
        assert.equal(pending.length, 2);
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
        assert.deepEqual(
          slots,
          winner
            ? [
                { day: "2027-02-12", load: 1 },
                { day: "2027-02-15", load: 0.17 },
              ]
            : [
                { day: "2027-01-29", load: 0.38 },
                { day: "2027-02-01", load: 0.73 },
                { day: "2027-02-02", load: 0.06 },
              ],
        );
        await rebase();
        const text = (await dialog.innerText())
          .split("\n")
          .filter((t) =>
            /写入计划|没有待保存的调整|无法完整|第 2 步|已保存/.test(t),
          );
        console.log({ winner, reload, slots, text });
        if (!winner) {
          assert.match(text.join(" "), /已写入计划/);
          await btn("保留已保存的操作并重算").click();
          assert.match(await dialog.innerText(), /第 2 步未完成|日期已变化/);
        } else assert.match(text.join(" "), /没有待保存的调整/);
        assert.equal((await read()).revision, result.revision);
      },
    );
