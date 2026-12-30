import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
import { schedule } from "../../src/domain/plan.ts";
for (const amount of [0.35, 1])
  await studio(
    (p, data) => {
      p.from = "2027-01-04";
      p.rootTasks[0].days = 0.75;
      data.projects.push({
        ...p,
        id: "q",
        name: "外项",
        rootTasks: [
          {
            ...p.rootTasks[0],
            id: "ext",
            owner: "p2",
            start: "2027-01-29",
            days: 0.25,
            rate: 0.25,
          },
        ],
      });
    },
    async ({ dialog, row, btn, page, read, save, openStudio }) => {
      await row("a").locator(".studioPick").click();
      await btn("分给周宁").click();
      await dialog.getByLabel("批次起点").fill("2027-01-29");
      await btn("确认落位").click();
      const choose = async (name) => {
        await btn(name).waitFor();
        const focus = await page.evaluate(
          () => document.activeElement.innerText,
        );
        console.log({ name, focus });
        assert.equal(focus, name);
        await page.keyboard.press("Enter");
        await dialog.locator(".studioPanel").waitFor({ state: "hidden" });
        assert.ok(await dialog.isVisible());
        assert.ok(await btn("预览更改").isEnabled());
      };
      await btn("退出沉浸排期").press("Enter");
      await choose("继续编辑");
      const data = (await read()).data;
      Object.assign(data.projects[1].rootTasks[0], {
        days: amount,
        rate: amount,
      });
      await save(data);
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      await btn("核对新版本").press("Enter");
      await choose("重算并核对");
      assert.equal((await read()).revision, 3);
      await btn("预览更改").click();
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
      await page.reload();
      await openStudio();
      await row("a").waitFor();
      const latest = await read();
      assert.equal(latest.revision, 4);
      assert.deepEqual(latest.data.projects[1], data.projects[1]);
      const timeline = schedule(
        latest.data.projects[0].rootTasks[0],
        {},
      ).timeline;
      assert.deepEqual(
        timeline,
        amount === 1
          ? [{ day: "2027-02-01", load: 0.75 }]
          : [
              { day: "2027-01-29", load: 0.65 },
              { day: "2027-02-01", load: 0.1 },
            ],
      );
    },
  );
