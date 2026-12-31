import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const failures = [];
const capacity = !!process.env.STUDIO_LIMIT_CAP;
const steps = Number(process.env.STUDIO_LIMIT_STEPS || 31);
const release = !process.env.STUDIO_LIMIT_PURE;
const before = "2027-01-29",
  after = "2027-02-04";
for (const mode of capacity ? ["second"] : ["direct", "reopen", "second"]) {
  await studio(
    (p) => {
      p.from = "2027-01-04";
      Object.assign(p.rootTasks[0], { owner: "p2", start: before });
      p.rootTasks[1].owner = "p0";
      p.studio = { order: [..."abcd"], batches: [["a"], ["b"]], fixed: [] };
    },
    async ({
      row,
      btn,
      dialog,
      openStudio,
      page,
      read,
      save,
      rebase,
      order,
    }) => {
      const choose = (id) => row(id).locator(".studioName").click();
      const field = dialog.getByLabel("批次起点");
      const check = async (d) => {
        await choose("a");
        assert.equal(await field.inputValue(), d);
      };
      const reopen = async () => {
        await btn("退出沉浸排期").click();
        await btn("保留并退出").click();
        await dialog.waitFor({ state: "hidden" });
        await page.reload();
        await openStudio();
        await row("a").waitFor();
      };
      const shift = async () => {
        await check(before);
        await field.fill(after);
        await btn("整体平移").click();
      };
      await row("c").locator(".studioRank").press("ArrowDown");
      if (release) {
        await choose("b");
        await field.fill("");
        await btn("单项操作").click();
        await btn("清除本项日期与人选，保留依赖").click();
      } else await shift();
      for (let i = 0; i < steps; i++)
        await row("c")
          .locator(".studioRank")
          .press(i % 2 ? "ArrowDown" : "ArrowUp");
      if (release) await shift();
      if (capacity) {
        const count = steps + (release ? 3 : 2);
        const local = () =>
          page.evaluate(() => {
            const key = Object.keys(sessionStorage).find(
              (k) => k.startsWith("sx-studio-") && !k.endsWith(":hints"),
            );
            return key
              ? JSON.parse(sessionStorage.getItem(key)).actions.length
              : 0;
          });
        console.log({ count, stored: await local() });
        assert.equal(await local(), count > 500 ? 0 : count);
        if (count === 501) {
          assert.match(await dialog.innerText(), /仅当前页面/);
          await btn("撤销").click();
          assert.equal(await local(), 500);
          await btn("重做").click();
          assert.equal(await local(), 0);
          await btn("退出沉浸排期").click();
          assert.equal(await btn("保留并退出").isVisible(), false);
          await btn("继续编辑").click();
        } else if (count <= 500) await reopen();
      }
      const next = (await read()).data;
      next.calendar["2027-01-30"] = true;
      await save(next);
      await rebase();
      if (mode !== "direct") await reopen();
      if (mode === "second") {
        const latest = (await read()).data;
        latest.calendar["2027-02-06"] = true;
        await save(latest);
        await rebase();
        await reopen();
      }
      await check(after);
      assert.deepEqual(await order(), [..."abcd"]);
      let n = 0;
      while (n < 30 && (await btn("撤销").isEnabled())) {
        await btn("撤销").click();
        n++;
        await choose("a");
        if ((await field.inputValue()) === before) break;
      }
      await check(before);
      assert.ok(n > 0);
      await btn("重做").click();
      await check(after);
      await btn("撤销").click();
      await check(before);
      const more = await btn("撤销").isEnabled();
      if (release && more) {
        await btn("撤销").click();
        await choose("b");
        if (await btn("确认落位").isVisible()) {
          const value = await field.inputValue();
          if (value !== "" || (await btn("确认落位").isEnabled()))
            failures.push({ mode, value });
        }
      }
      console.log({ steps, mode, release, n, more });
      assert.equal((await read()).revision, mode === "second" ? 4 : 3);
    },
  );
}
assert.deepEqual(failures, []);
