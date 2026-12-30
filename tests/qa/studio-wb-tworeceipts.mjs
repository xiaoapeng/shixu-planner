import { studio } from "./studio-wb-fixture.mjs";
import assert from "node:assert/strict";
for (const reload of [
  [false, false],
  [true, true],
  [true, false],
])
  await studio(
    () => {},
    async ({ btn, row, read, dialog, page, rebase, openStudio, order }) => {
      const pending = [];
      await page.route("**/api/plan", async (route) => {
        const data = route.request().postDataJSON();
        if (data.op !== "save") return route.continue();
        pending.push({ url: route.request().url(), data });
        return route.abort("failed");
      });
      for (const [i, id] of ["a", "c"].entries()) {
        await row(id).locator(".studioRank").press("ArrowDown");
        await btn("预览更改").click();
        await btn("确认保存").click();
        await dialog.locator(".studioPanelBody .studioWarn").waitFor();
        await page.keyboard.press("Escape");
        if (!i) await btn("撤销").click();
        await btn("退出沉浸排期").click();
        await btn("保留并退出").click();
        if (reload[i]) await page.reload();
        await openStudio();
        await row("a").waitFor();
        assert.match(await dialog.innerText(), /保存待核对/);
      }
      assert.deepEqual(await order(), ["a", "b", "d", "c"]);
      assert.equal(pending.length, 2);
      const res = await page.request.post(pending[0].url, {
        headers: { origin: new URL(pending[0].url).origin, "x-shixu": "1" },
        data: pending[0].data,
      });
      assert.equal(res.status(), 200);
      await rebase();
      const message = (await dialog.innerText())
        .split("\n")
        .filter((t) => /已写入计划|重算|没有待保存的调整/.test(t));
      console.log(reload, message.slice(-2), await order());
      assert.deepEqual((await read()).data.projects[0].studio.order, [
        "b",
        "a",
        "c",
        "d",
      ]);
      assert.match(message.join(" "), /已写入计划/);
      await btn("保留已保存的操作并重算").click();
      assert.deepEqual(await order(), ["b", "a", "d", "c"]);
    },
  );
