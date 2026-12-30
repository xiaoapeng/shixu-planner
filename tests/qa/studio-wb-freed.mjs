import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
import { schedule } from "../../src/domain/plan.ts";
for (const repair of [false, true])
  for (const released of [false, true])
    await studio(
      (p) => {
        p.from = "2026-12-01";
        Object.assign(p.rootTasks[0], {
          owner: "p2",
          start: "2026-12-30",
          days: repair ? 1.2 : 2.2,
          ...(repair ? { actual: "2026-12-30" } : {}),
          delivery: {
            strategy: repair ? "parallel" : "after",
            unit: "work",
            testDays: 1,
            actual: "2026-12-30",
            repair: 0.2,
            ...(released
              ? { [repair ? "freeRepair" : "freeDevelopment"]: "2026-12-30" }
              : {}),
          },
        });
        p.rootTasks[1].owner = "p2";
      },
      async ({ row, dialog, btn, read }) => {
        await row("a").locator(".studioName").click();
        const title = await row("a")
          .locator(".studioBar")
          .getAttribute("title");
        const day = await row("a")
          .locator('.studioBar span[title^="2026-12-31"]')
          .getAttribute("title");
        const balance = await dialog
          .locator('.studioBalance [title^="2026-12-31"]')
          .getAttribute("title");
        const label = await row("a").innerText();
        await row("b").locator(".studioName").click();
        await dialog.getByLabel("批次起点").fill("2026-12-31");
        await btn("确认落位").click();
        await btn("预览更改").click();
        await btn("确认保存").click();
        await dialog.waitFor({ state: "hidden" });
        const [a, b] = (await read()).data.projects[0].rootTasks;
        assert.equal(a.days, repair ? 1.2 : 2.2);
        assert.equal(
          balance,
          "2026-12-31 剩余 " + (released ? 1 : repair ? 0.8 : 0) + " 人日",
        );
        assert.equal(
          schedule(b, {}).slots[0].load,
          repair && !released ? 0.8 : 1,
        );
        assert.equal(b.start, released || repair ? "2026-12-31" : "2027-01-01");
        console.log({ released, title, day, balance, label, start: b.start });
        assert.equal(/已释放/.test(day), released);
        assert.equal(/已释放/.test(title), released);
      },
    );
