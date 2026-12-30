import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
import { schedule } from "../../src/domain/plan.ts";
const fri = "2027-01-29",
  sat = "2027-01-30",
  mon = "2027-02-01",
  tue = "2027-02-02";
for (const remote of [false, true])
  await studio(
    (p, data) => {
      p.from = "2027-01-04";
      data.projects.push({
        ...p,
        id: "q",
        name: "外部",
        rootTasks: [
          {
            ...p.rootTasks[3],
            id: "ext",
            start: fri,
            owner: "p2",
            days: 1.95,
            profile: [0.51, 0.76, 0.68],
          },
        ],
      });
      if (!remote) data.calendar = { [sat]: true, [mon]: false };
    },
    async ({ row, dialog, btn, read, save, rebase, page, openStudio }) => {
      await row("a").locator(".studioPick").click();
      await btn("设为固定投入").click();
      await dialog.getByLabel("固定投入负责人").selectOption("p2");
      await dialog.getByLabel("固定开始日期").fill(fri);
      await dialog.getByLabel("固定结束日期").fill(tue);
      const rate = dialog.getByLabel("每工作日投入（人日）");
      await rate.fill("0.23");
      await rate.blur();
      await btn("应用固定投入").click();
      const select = async () => {
        await row("a").locator(".studioName").click();
        await btn("全局").click();
      };
      const low = async (d) => {
        const tick = dialog.locator('[data-studio-balance="' + d + '"]');
        const title = await tick.getAttribute("title", { timeout: 2000 });
        assert.ok(title.includes(d + " 最低余量 0.01 人日"), title);
        return tick;
      };
      await select();
      await low(remote ? mon : sat);
      if (remote) {
        const data = (await read()).data;
        data.calendar = { [sat]: true, [mon]: false };
        await save(data);
        await rebase();
        await select();
      }
      const check = async () => {
        const tick = await low(sat);
        await tick.press("Enter");
        assert.equal(
          await page.evaluate(() => document.activeElement.dataset.studioDay),
          sat,
        );
        for (const [d, n] of [
          [fri, 0.26],
          [sat, 0.01],
          [tue, 0.09],
        ])
          assert.equal(
            await dialog
              .locator('.studioBalance [title="' + d + " 剩余 " + n + ' 人日"]')
              .count(),
            1,
            d,
          );
        assert.equal(
          await dialog.locator('[data-studio-day="' + mon + '"]').count(),
          0,
        );
      };
      await check();
      await btn("预览更改").click();
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
      await page.reload();
      await openStudio();
      await select();
      await check();
      const latest = await read();
      const p = latest.data.projects[0],
        slots = schedule(p.rootTasks[0], latest.data.calendar).slots;
      console.log({ remote, slots, revision: latest.revision });
      assert.deepEqual(
        slots.map((s) => [s.day, s.load]),
        [
          [fri, 0.23],
          [sat, 0.23],
          [tue, 0.23],
        ],
      );
      assert.deepEqual(p.studio.fixed, [
        { id: "a", from: fri, to: tue, rate: 0.23 },
      ]);
      assert.deepEqual(
        latest.data.projects[1].rootTasks[0].profile,
        [0.51, 0.76, 0.68],
      );
    },
  );
