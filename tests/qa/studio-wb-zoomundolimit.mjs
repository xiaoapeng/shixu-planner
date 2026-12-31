import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const steps = Number(process.env.STUDIO_LIMIT_STEPS || 29);
const failures = [];
for (const value of ["2027-02-16", ""])
  await studio(
    (p) => {
      p.rootTasks[1].owner = "p0";
      p.studio = { order: [..."abcd"], fixed: [], batches: [["b"]] };
    },
    async ({
      row,
      btn,
      dialog,
      openStudio,
      read,
      page,
      order,
      save,
      rebase,
    }) => {
      const choose = () => row("b").locator(".studioName").click();
      await row("c").locator(".studioRank").press("ArrowDown");
      await choose();
      const field = dialog.getByLabel("批次起点");
      await field.fill(value);
      await btn("单项操作").click();
      await btn("清除本项日期与人选，保留依赖").click();
      for (let i = 0; i < steps; i++)
        await row("c")
          .locator(".studioRank")
          .press(i % 2 ? "ArrowDown" : "ArrowUp");
      const reopen = async () => {
        await btn("退出沉浸排期").click();
        await btn("保留并退出").click();
        await dialog.waitFor({ state: "hidden" });
        await page.reload();
        await openStudio();
        await row("b").waitFor();
      };
      if (process.env.STUDIO_LIMIT_REBASE) {
        if (process.env.STUDIO_LIMIT_RELOAD) await reopen();
        const data = (await read()).data;
        data.calendar["2027-01-30"] = true;
        await save(data);
        await rebase();
        if (process.env.STUDIO_LIMIT_REEXIT) await reopen();
        await choose();
        let n = 0;
        while (n < 30 && (await btn("撤销").isEnabled())) {
          await btn("撤销").click();
          n++;
          await choose();
          if (await btn("确认落位").isVisible()) break;
        }
        const visible = await btn("确认落位").isVisible(),
          after = visible ? await field.inputValue() : undefined;
        const enabled = visible && (await btn("确认落位").isEnabled());
        let saved;
        if (enabled) {
          await btn("确认落位").click();
          await btn("预览更改").click();
          await btn("确认保存").click();
          await dialog.waitFor({ state: "hidden" });
          const latest = await read();
          assert.equal(latest.revision, 4);
          saved = latest.data.projects[0].rootTasks[1].start;
        } else assert.equal((await read()).revision, 3);
        const result = { steps, n, value, visible, after, enabled, saved };
        console.log(JSON.stringify(result));
        if (
          visible &&
          (after !== value ||
            enabled !== !!value ||
            (enabled && saved !== value))
        )
          failures.push(result);
        if (!visible) assert.ok(steps >= 30);
        return;
      }
      await reopen();
      for (let i = 0; i < 30; i++) {
        assert.ok(await btn("撤销").isEnabled(), String(i));
        await btn("撤销").click();
      }
      assert.ok(await btn("撤销").isDisabled());
      await choose();
      if (steps === 29) {
        assert.deepEqual(await order(), [..."abdc"]);
        assert.equal(await field.inputValue(), value);
        await btn("重做").click();
        await reopen();
        await btn("撤销").click();
        await choose();
        assert.equal(await field.inputValue(), value);
        assert.equal(await btn("确认落位").isEnabled(), !!value);
      } else {
        assert.equal(await btn("确认落位").isVisible(), false);
      }
      console.log({ value, steps, order: await order() });
      assert.equal((await read()).revision, 2);
    },
  );

assert.deepEqual(failures, []);
