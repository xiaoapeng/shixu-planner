import { studio } from "./studio-wb-fixture.mjs";
import assert from "node:assert/strict";
export async function checkReceipt({
  undo,
  reopen = false,
  reload = false,
  closeClean = false,
}) {
  await studio(
    () => {},
    async ({ openStudio, row, read, page, dialog, btn, rebase, order }) => {
      const a = row("a").locator(".studioRank");
      await a.press("ArrowDown");
      let pending;
      await page.route("**/api/plan", async (route) => {
        const body = route.request().postDataJSON();
        if (body.op === "save" && !pending) {
          pending = { url: route.request().url(), data: body };
          return route.abort("failed");
        }
        return route.continue();
      });
      await btn("预览更改").click();
      await btn("确认保存").click();
      await dialog.locator(".studioPanelBody .studioWarn").waitFor();
      await page.keyboard.press("Escape");
      if (undo) await btn("撤销").click();
      if (closeClean) {
        assert.deepEqual(await order(), ["a", "b", "c", "d"]);
        await btn("退出沉浸排期").click();
        const warning = (await dialog.isVisible())
          ? await dialog.innerText()
          : "";
        const response = await page.request.post(pending.url, {
          headers: { origin: new URL(pending.url).origin, "x-shixu": "1" },
          data: pending.data,
        });
        assert.equal(response.status(), 200);
        const saved = (await read()).data.projects[0].studio.order;
        console.log({ warning: warning.slice(-150), saved });
        assert.deepEqual(saved, ["b", "a", "c", "d"]);
        assert.match(warning, /保存结果尚未确认|未确认|仍可能|不会撤回/);
        return;
      }
      await row("c").locator(".studioRank").press("ArrowDown");
      const wanted = await order();
      if (reopen) {
        await btn("退出沉浸排期").click();
        console.log(await dialog.locator(".studioPanelBody").innerText());
        await btn("保留并退出").click();
        if (reload) await page.reload();
        await openStudio();
        await row("a").waitFor();
        assert.deepEqual(await order(), wanted);
      }
      const res = await page.request.post(pending.url, {
        headers: { origin: new URL(pending.url).origin, "x-shixu": "1" },
        data: pending.data,
      });
      assert.equal(res.status(), 200);
      await rebase();
      if (undo) {
        console.log(await order(), (await dialog.innerText()).slice(-230));
        const warning = await dialog.locator(".studioPanelBody").innerText();
        assert.match(warning, /已写入计划/);
        assert.match(warning, /任务a/);
        assert.deepEqual((await read()).data.projects[0].studio.order, [
          "b",
          "a",
          "c",
          "d",
        ]);
        await btn("保留已保存的操作并重算").click();
      }
      const actual = await order();
      console.log(
        { undo, wanted, actual },
        (await dialog.innerText()).slice(-116),
      );
      assert.ok(await btn("预览更改").isEnabled());
      {
        await btn("预览更改").click();
        await btn("确认保存").click();
        await btn("确认保存").waitFor({ state: "hidden" });
        const result = await read();
        assert.deepEqual(result.data.projects[0].studio.order, [
          "b",
          "a",
          "d",
          "c",
        ]);
      }
    },
  );
}
