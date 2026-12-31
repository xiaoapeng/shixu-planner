import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const prior = "2099-12-30",
  end = "2099-12-31";
const pick = !!process.env.STUDIO_FIXED_PICK;
for (const [until, working] of [
  [prior, true],
  [end, true],
  [prior, false],
])
  await studio(
    (p, data) => {
      p.from = "2099-12-01";
      p.to = end;
      p.freezeUntil = until;
      data.calendar = { [end]: working };
      p.rootTasks[0].owner = "p2";
    },
    async ({ dialog, row, read, btn }) => {
      await btn("全局").click();
      await row("a")
        .locator(pick ? ".studioPick" : ".studioName")
        .click();
      if (!pick) await btn("单项操作").click();
      const open = btn(pick ? "设为固定投入" : "将本项设为固定投入");
      if (await open.isDisabled()) {
        assert.ok(until === end || !working);
        assert.equal((await read()).revision, 2);
        assert.match(await dialog.innerText(), new RegExp("冻结至 " + until));
        return;
      }
      await open.click();
      const dates = await dialog
        .locator('.studioForm input[type="date"]')
        .evaluateAll((list) =>
          list.map((e) => ({
            value: e.value,
            max: e.max,
            overflow: e.validity.rangeOverflow,
          })),
        );
      const message = await dialog.locator(".studioForm").innerText();
      const disabled = await btn("应用固定投入").isDisabled();
      console.log({ until, dates, message, disabled });
      assert.equal(disabled, until === end || !working);
      assert.equal(dates.length, 2);
      assert.ok(dates.every((d) => !d.overflow));
      if (until === end || !working) {
        assert.match(message, new RegExp("冻结至 " + until));
        assert.equal((await read()).revision, 2);
      } else {
        assert.deepEqual(
          dates.map((d) => d.value),
          [end, end],
        );
        await btn("应用固定投入").click();
        await btn("预览更改").click();
        await btn("确认保存").click();
        await dialog.waitFor({ state: "hidden" });
        const p = (await read()).data.projects[0];
        assert.deepEqual(p.studio.fixed, [
          { id: "a", from: end, to: end, rate: 0.1 },
        ]);
      }
    },
    "2099-12-25",
  );
