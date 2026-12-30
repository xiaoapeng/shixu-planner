import { studio } from "./studio-wb-fixture.mjs";
import assert from "node:assert/strict";
for (const limit of [500, 501])
  await studio(
    () => {},
    async ({ row, page, btn, dialog, order, openStudio, read, rebase }) => {
      const initial = await read();
      await row("a").locator(".studioRank").press("ArrowDown");
      await row("c").locator(".studioRank").focus();
      for (let i = 0; i < limit - 2; i++)
        await page.keyboard.press(i % 2 ? "ArrowUp" : "ArrowDown");
      const status = async () => (await dialog.innerText()).slice(0, 80);
      const previous = await order();
      console.log(limit - 1, previous);
      assert.match(await status(), /本标签页已暂存/);
      await row("c")
        .locator(".studioRank")
        .press(limit === 500 ? "ArrowDown" : "ArrowUp");
      const submitted = await order();
      console.log(limit, submitted);
      assert.match(
        await status(),
        limit === 501 ? /仅当前页面/ : /本标签页已暂存/,
      );
      let pending;
      await page.route("**/api/plan", async (route) => {
        const data = route.request().postDataJSON();
        if (data.op === "save" && !pending) {
          pending = { url: route.request().url(), data };
          return route.abort("failed");
        }
        return route.continue();
      });
      await btn("预览更改").click();
      await btn("确认保存").click();
      await dialog.locator(".studioPanelBody .studioWarn").waitFor();
      await page.keyboard.press("Escape");
      await btn("撤销").click();
      const before = await status();
      console.log("撤销至", limit - 1, before.slice(0, 38));
      assert.deepEqual(await order(), previous);
      assert.equal((await read()).revision, initial.revision);
      await btn("退出沉浸排期").click();
      console.log(await dialog.locator(".studioPanelBody").innerText());
      if (await btn("保留并退出").isVisible()) {
        await btn("保留并退出").click();
        await page.reload();
        await openStudio();
        await row("a").waitFor();
        const reopened = await status();
        console.log("重开", reopened.slice(0, 38));
        assert.deepEqual(await order(), previous);
        const res = await page.request.post(pending.url, {
          headers: { origin: new URL(pending.url).origin, "x-shixu": "1" },
          data: pending.data,
        });
        assert.equal(res.status(), 200);
        assert.deepEqual(
          (await read()).data.projects[0].studio.order,
          submitted,
        );
        await rebase();
        const message = (await dialog.innerText())
          .split("\n")
          .filter((t) => /已写入计划|重算|没有待保存的调整/.test(t));
        console.log(message.slice(-2));
        assert.match(reopened, /保存待核对/);
        assert.match(message.join(" "), /已写入计划/);
      } else {
        assert.equal(limit, 501);
        assert.match(before, /仅当前页面/);
        const res = await page.request.post(pending.url, {
          headers: { origin: new URL(pending.url).origin, "x-shixu": "1" },
          data: pending.data,
        });
        assert.equal(res.status(), 200);
        assert.deepEqual(
          (await read()).data.projects[0].studio.order,
          submitted,
        );
      }
    },
  );
