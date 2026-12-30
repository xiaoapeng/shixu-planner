import { studio } from "./studio-wb-fixture.mjs";
import assert from "node:assert/strict";

for (const reload of [false, true])
  await studio(
    (p) => {
      const [a, b] = p.rootTasks;
      a.owner = "p2";
      a.start = "2027-01-04";
      b.owner = "p0";
      b.start = "2027-01-05";
      b.predecessors = [{ id: "a", lag: 0 }];
    },
    async ({ row, btn, dialog, page, openStudio, read, order }) => {
      let pending;
      await page.route("**/api/plan", (route) => {
        const req = route.request();
        if (req.postDataJSON().op === "save" && !pending) {
          pending = { url: req.url(), data: req.postDataJSON() };
          return route.abort("failed");
        }
        return route.continue();
      });
      await row("a").locator(".studioBar").press("ArrowRight");
      await btn("预览更改").click();
      await btn("确认保存").click();
      await btn("保存并顺延 1 项", page).click();
      await dialog.locator("[data-save-pending=true]").waitFor();
      await page.keyboard.press("Escape");

      await row("c").locator(".studioRank").press("ArrowDown");
      await row("b").locator(".studioName").click();
      await dialog.getByLabel("批次起点").fill("2027-01-08");
      await btn("整体平移").click();
      assert.ok(await btn("撤销").isEnabled());
      await btn("退出沉浸排期").click();
      await btn("保留并退出").click();
      if (reload) await page.reload();
      await openStudio();
      await row("a").waitFor();
      assert.deepEqual(await order(), ["a", "b", "d", "c"]);
      const response = await page.request.post(pending.url, {
        headers: { origin: new URL(pending.url).origin, "x-shixu": "1" },
        data: pending.data,
      });
      assert.equal(response.status(), 200);
      const saved = (await read()).data.projects[0];
      assert.deepEqual(
        saved.rootTasks.slice(0, 2).map((t) => t.start),
        ["2027-01-05", "2027-01-06"],
      );
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      await btn("核对新版本").click();

      await btn("重算并核对").click();
      const text = (await dialog.innerText())
        .split("\n")
        .filter((t) => t.includes("步未完成"));
      if (text.length) {
        await page.keyboard.press("Escape");
        console.log({ reload, text, undo: await btn("撤销").isEnabled() });
        assert.ok(await btn("撤销").isEnabled());
        await btn("撤销").click();
        await btn("撤销").click();
        assert.deepEqual(await order(), ["a", "b", "c", "d"]);
        assert.ok(await btn("撤销").isDisabled());
        await page.keyboard.press("Control+z");
        assert.ok(await btn("撤销").isDisabled());
        assert.equal((await read()).revision, 3);
        await btn("重做").click();
        assert.deepEqual(await order(), ["a", "b", "d", "c"]);
        await btn("核对新版本").click();
        await btn("重算并核对").click();
      }
      assert.deepEqual(await order(), ["a", "b", "d", "c"]);
      assert.ok(await btn("预览更改").isEnabled());
      await btn("预览更改").click();
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
      const result = (await read()).data.projects[0];
      assert.deepEqual(result.studio.order, ["a", "b", "d", "c"]);
      assert.equal(
        result.rootTasks[1].start,
        text.length ? "2027-01-06" : "2027-01-08",
      );
    },
  );
