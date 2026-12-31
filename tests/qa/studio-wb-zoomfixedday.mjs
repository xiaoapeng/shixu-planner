import assert from "node:assert/strict";
import { mock } from "node:test";
import { studio } from "./studio-wb-fixture.mjs";
import { today } from "../../src/runtime.ts";

const day = "2028-02-29",
  next = "2028-03-01",
  end = "2028-03-03";
const midnight = Date.parse(next + "T00:00:00+08:00");
for (const mode of ["only", "order", "existing"]) {
  mock.timers.enable({ apis: ["Date"], now: midnight - 5000 });
  try {
    await studio(
      (p) => {
        p.from = "2028-02-01";
        p.to = "2028-03-31";
        const b = p.rootTasks[1];
        b.owner = "p0";
        p.studio = { order: [..."abcd"], batches: [["b"]], fixed: [] };
        if (mode === "existing") {
          Object.assign(b, { days: 0.2, start: day, rate: 0.2 });
          p.studio.batches = [];
          p.studio.fixed = [{ id: "b", from: day, to: day, rate: 0.2 }];
        }
      },
      async ({ page, dialog, btn, row, read, rebase }) => {
        await page.clock.setFixedTime(new Date(Date.now()));
        assert.equal(today(), day);
        if (mode === "order")
          await row("c").locator(".studioRank").press("ArrowDown");
        await row("b").locator(".studioName").click();
        if (mode === "existing") await btn("编辑固定投入", dialog.locator(".studioOps")).click();
        else {
          await btn("单项操作").click();
          await btn("将本项设为固定投入").click();
        }
        const fields = [
          "固定开始日期",
          "固定结束日期",
          "每工作日投入（人日）",
        ].map((n) => dialog.getByLabel(n));
        const expected = [day, end, "0.23"];
        for (const [i, f] of fields.entries()) await f.fill(expected[i]);
        assert.ok(await btn("应用固定投入").isEnabled());
        mock.timers.setTime(midnight + 5000);
        await page.clock.setFixedTime(new Date(Date.now()));
        assert.equal(today(), next);
        await rebase();
        assert.equal((await read()).revision, 2);
        if (mode === "existing") {
          assert.ok(!(await fields[0].isVisible()));
          assert.match(await dialog.innerText(), /未套用原固定投入/);
          assert.equal((await read()).data.projects[0].rootTasks[1].days, 0.2);
          return;
        }
        assert.ok(await fields[0].isVisible());
        assert.deepEqual(
          await Promise.all(fields.map((f) => f.inputValue())),
          expected,
        );
        console.log(mode, await dialog.locator(".studioForm").innerText());
        assert.ok(await btn("应用固定投入").isDisabled());
        await fields[0].fill(next);
        await btn("应用固定投入").click();
        await btn("预览更改").click();
        await btn("确认保存").click();
        await dialog.waitFor({ state: "hidden" });
        const latest = await read(),
          p = latest.data.projects[0];
        assert.equal(latest.revision, 3);
        assert.deepEqual(p.studio.order, [
          ...(mode === "order" ? "abdc" : "abcd"),
        ]);
        assert.deepEqual(p.studio.fixed, [
          { id: "b", from: next, to: end, rate: 0.23 },
        ]);
        assert.equal(p.rootTasks[1].days, 0.69);
      },
      day,
    );
  } finally {
    mock.timers.reset();
  }
}
