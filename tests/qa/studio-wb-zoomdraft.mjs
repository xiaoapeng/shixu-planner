import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
import { schedule } from "../../src/domain/plan.ts";
const fri = "2027-01-29",
  sat = "2027-01-30",
  mon = "2027-02-01",
  tue = "2027-02-02";
for (const input of ["", fri, mon])
  for (const weekend of [false, true])
    await studio(
      (p, data) => {
        p.from = "2027-01-01";
        p.to = "2027-03-31";
        Object.assign(p.rootTasks[0], { owner: "p2", days: 0.81 });
        p.rootTasks[1].owner = "p0";
        p.studio = { order: [..."abcd"], batches: [["a"], ["b"]], fixed: [] };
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
              start: fri,
              days: 1.2,
              profile: [0.31, 0.89],
            },
          ],
        });
      },
      async ({
        row,
        page,
        dialog,
        btn,
        read,
        save,
        rebase,
        order,
        openStudio,
      }) => {
        const choose = (id) => row(id).locator(".studioName").click();
        const start = dialog.getByLabel("批次起点"),
          check = async () => {
            assert.equal(await start.inputValue(), input);
            assert.equal(await btn("确认落位").isEnabled(), !!input);
          };
        await choose("a");
        await start.fill(input);
        await btn("月").click();
        await check();
        await row("c").locator(".studioRank").press("ArrowDown");
        await choose("a");
        await check();
        await btn("全局").click();
        await btn("放大时间轴").click();
        await btn("撤销").click();
        await choose("a");
        await check();
        assert.ok(await btn("预览更改").isDisabled());
        await btn("重做").click();
        assert.deepEqual(await order(), [..."abdc"]);
        await choose("b");
        await start.fill(tue);
        await btn("周").click();
        await choose("a");
        await check();
        const remote = (await read()).data;
        remote.calendar[sat] = weekend;
        remote.projects[1].rootTasks[0].profile = [0.89, 0.31];
        await save(remote);
        await rebase();
        await choose("b");
        assert.equal(await start.inputValue(), tue);
        await choose("a");
        await check();
        await btn("全局").click();
        await check();
        if (!input) await start.fill(fri);
        await btn("确认落位").click();
        await btn("月").click();
        await btn("退出沉浸排期").click();
        await btn("保留并退出").click();
        await page.reload();
        await openStudio();
        await row("a").waitFor();
        await btn("周").click();
        await btn("撤销").click();
        assert.deepEqual(await order(), [..."abdc"]);
        await btn("重做").click();
        await btn("预览更改").click();
        await btn("确认保存").click();
        await dialog.waitFor({ state: "hidden" });
        await page.reload();
        await openStudio();
        await row("a").waitFor();
        const after = await read();
        assert.equal(after.revision, 4);
        assert.deepEqual(after.data.projects[1], remote.projects[1]);
        const [a, b] = after.data.projects[0].rootTasks;
        assert.equal(b.start, "");
        const slots = schedule(a, after.data.calendar).slots;
        console.log({ input, weekend, slots });
        assert.deepEqual(
          slots,
          input === mon
            ? weekend
              ? [{ day: mon, load: 0.81 }]
              : [
                  { day: mon, load: 0.69 },
                  { day: tue, load: 0.12 },
                ]
            : [
                { day: fri, load: 0.11 },
                { day: weekend ? sat : mon, load: 0.69 },
                { day: weekend ? mon : tue, load: 0.01 },
              ],
        );
      },
    );
