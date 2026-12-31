import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
import { schedule } from "../../src/domain/plan.ts";
const start = "2028-02-25",
  leap = "2028-02-29",
  wed = "2028-03-01",
  thu = "2028-03-02";
for (const early of [false, true])
  await studio(
    (p, data) => {
      p.from = "2028-02-01";
      p.to = "2028-03-31";
      Object.assign(p.rootTasks[0], {
        owner: "p0",
        start,
        days: 0.85,
        rate: 0.85,
        profile: [0, 0, 0, 0.85],
      });
      data.projects.push({
        ...p,
        id: "q",
        name: "外部",
        rootTasks: [
          {
            ...p.rootTasks[0],
            id: "ext",
            start: wed,
            owner: "p2",
            days: 0.75,
            rate: 1,
            profile: [0.61, 0.14],
          },
        ],
      });
    },
    async ({ row, page, btn, dialog, read, rebase, save, openStudio }) => {
      await btn("全局").click();
      await row("c").locator(".studioRank").press("ArrowDown");
      const pick = btn("分给周宁");
      const inspect = async (updated) => {
        await row("a").locator(".studioOwner").click();
        await pick
          .getByText(updated ? "保留原排期" : "按余量改派", { exact: true })
          .first()
          .waitFor();
        const day = updated ? thu : wed;
        assert.ok(
          (await dialog.locator(".studioPanelBody").innerText()).includes(
            "首个投入日 " + day,
          ),
        );
        const label = await pick.innerText();
        assert.ok(
          label.includes(updated ? "余 0.86 人日" : "余 0.39 人日"),
          label,
        );
        if (!updated) assert.ok(label.includes("0.39 + 0.46 人日"), label);
        console.log({ early, day, label });
      };
      await inspect(false);
      if (early) await pick.click();
      else await page.keyboard.press("Escape");
      const next = (await read()).data;
      next.calendar[leap] = false;
      await save(next);
      await rebase();
      if (!early) {
        await inspect(true);
        await pick.click();
      }
      await btn("撤销").click();
      await btn("重做").click();
      assert.equal((await read()).revision, 3);
      await btn("预览更改").click();
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
      await page.reload();
      await openStudio();
      const latest = await read(),
        p = latest.data.projects[0];
      console.log(
        p.rootTasks[0],
        schedule(p.rootTasks[0], latest.data.calendar).slots,
      );
      assert.equal(latest.revision, 4);
      assert.deepEqual(latest.data.projects[1], next.projects[1]);
      assert.deepEqual(p.studio.order, [..."abdc"]);
      assert.deepEqual(p.rootTasks[0], {
        ...next.projects[0].rootTasks[0],
        owner: "p2",
      });
      assert.deepEqual(schedule(p.rootTasks[0], latest.data.calendar).slots, [
        { day: thu, load: 0.85 },
      ]);
    },
    "2028-02-22",
  );
