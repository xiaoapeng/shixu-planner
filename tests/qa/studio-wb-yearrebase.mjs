import assert from "node:assert/strict";
import { mock } from "node:test";
import { studio } from "./studio-wb-fixture.mjs";
import { schedule } from "../../src/domain/plan.ts";
const start = "2026-12-31",
  next = "2027-01-01",
  mon = "2027-01-04";
for (const holiday of [false, true]) {
  mock.timers.enable({
    apis: ["Date"],
    now: Date.parse("2026-12-31T15:59:50Z"),
  });
  try {
    await studio(
      (p, data) => {
        p.from = "2026-12-01";
        p.rootTasks[0].owner = "p2";
        data.calendar = { [next]: holiday ? false : true };
        data.projects.push({
          ...p,
          id: "q",
          name: "外部",
          rootTasks: [
            {
              ...p.rootTasks[1],
              id: "borrow",
              owner: "p2",
              start: next,
              rate: 0.37,
              days: 0.37,
            },
          ],
        });
      },
      async ({ read, dialog, row, btn, page, openStudio }) => {
        await row("a").locator(".studioName").click();
        await dialog.getByLabel("批次起点").fill(start);
        await btn("确认落位").click();
        const before = await read();
        const time = Date.parse(next + "T00:00:02+08:00");
        mock.timers.setTime(time);
        await page.clock.setFixedTime(new Date(time));
        const res = page.waitForResponse((r) => r.url().endsWith("api/plan"));
        await page.evaluate(() => window.dispatchEvent(new Event("focus")));
        assert.equal((await res).status(), 200);
        await btn("核对新版本").click();
        await btn("重算并核对").click();
        console.log(
          holiday,
          (await dialog.innerText())
            .split("\n")
            .filter((t) => /重算|过期|历史|核对/.test(t)),
        );
        assert.equal((await read()).revision, before.revision);
        if (await btn("预览更改").isDisabled()) {
          assert.match(await dialog.innerText(), /第 1 步未完成/);
          return;
        }
        await btn("预览更改").click();
        console.log(await dialog.locator(".studioPanelBody").innerText());
        await btn("确认保存").click();
        await dialog.waitFor({ state: "hidden" });
        const latest = await read();
        assert.equal(latest.revision, before.revision + 1);
        assert.deepEqual(latest.data.projects[1], before.data.projects[1]);
        const t = latest.data.projects[0].rootTasks[0];
        const slots = schedule(t, latest.data.calendar).slots.map((s) => [
          s.day,
          s.load,
        ]);
        assert.deepEqual(slots, [
          [holiday ? mon : next, 0.63],
          [holiday ? "2027-01-05" : mon, 0.37],
        ]);
        await page.reload();
        await openStudio();
        await row("a").waitFor();
        assert.deepEqual((await read()).data, latest.data);
      },
      start,
    );
  } finally {
    mock.timers.reset();
  }
}
