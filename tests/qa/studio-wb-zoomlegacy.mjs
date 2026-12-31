import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
for (const format of [1, 2, 3])
  await studio(
    (p) => {
      p.rootTasks[0].owner = "p0";
      p.rootTasks[1].owner = "p2";
      p.studio = { order: [..."abcd"], batches: [["a"], ["b"]], fixed: [] };
    },
    async ({ page, btn, row, read, openStudio, dialog }) => {
      let pending;
      await page.route("**/api/plan", (route) => {
        const body = route.request().postDataJSON();
        if (body.op === "save" && !pending) {
          pending = { url: route.request().url(), data: body };
          return route.abort("failed");
        }
        return route.continue();
      });
      const choose = (id) => row(id).locator(".studioName").click();
      const field = dialog.getByLabel("批次起点");
      const keep = async () => {
        await btn("退出沉浸排期").click();
        await btn("保留并退出").click();
        await dialog.waitFor({ state: "hidden" });
      };
      const reopen = async () => {
        await page.reload();
        await openStudio();
        await dialog.locator("[data-save-pending=true]").waitFor();
      };
      await choose("a");
      await field.fill("2027-01-29");
      await btn("确认落位").click();
      await btn("预览更改").click();
      await btn("确认保存").click();
      await dialog.locator("[data-save-pending=true]").waitFor();
      await page.keyboard.press("Escape");
      await keep();
      // Preserve the actual in-memory server request and vary only its tab-local encoding.
      const version = await page.evaluate((format) => {
        const key = Object.keys(sessionStorage).find((k) =>
          k.startsWith("sx-studio-"),
        );
        const data = JSON.parse(sessionStorage.getItem(key));
        const [receipt] = data.attempts;
        delete data.hints;
        delete data.hintToken;
        sessionStorage.removeItem(key + ":hints");
        const { prefix, tail, ...rest } = receipt;
        if (prefix !== 1 || tail.length)
          throw Error("unexpected receipt shape");
        if (format === 1) data.attempts = [{ ...rest, actions: data.actions }];
        if (format === 3) {
          data.pool = [...data.actions];
          data.attempts = [{ ...rest, prefix: 0, tail: [0] }];
        }
        data.format = format;
        sessionStorage.setItem(key, JSON.stringify(data));
        return data.revision;
      }, format);
      assert.equal(version, 2);
      await reopen();
      await choose("a");
      assert.equal(await field.inputValue(), "2027-01-29");
      await row("c").locator(".studioRank").press("ArrowDown");
      await choose("b");
      if (process.env.STUDIO_LEGACY_EVICT) {
        await field.fill("2027-02-15");
        const removed = await page.evaluate(() => {
          const keys = Object.keys(sessionStorage).filter((k) =>
            k.startsWith("sx-studio-"),
          );
          for (const key of keys) sessionStorage.removeItem(key);
          return keys.length;
        });
        assert.ok(removed > 0);
      }
      await field.fill("2027-02-16");
      await keep();
      await reopen();
      await choose("b");
      assert.equal(await field.inputValue(), "2027-02-16");
      const response = await page.request.post(pending.url, {
        headers: { origin: new URL(pending.url).origin, "x-shixu": "1" },
        data: pending.data,
      });
      assert.equal(response.status(), 200);
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      await dialog.getByText(/上次提交已保存，请核对后续修改/).waitFor();
      await btn("核对新版本").click();
      await btn("重算并核对").click();
      assert.equal(await field.inputValue(), "2027-02-16");
      await btn("撤销").click();
      assert.ok(await btn("撤销").isDisabled());
      await btn("重做").click();
      await choose("b");
      assert.equal(await field.inputValue(), "2027-02-16");
      await btn("确认落位").click();
      await btn("预览更改").click();
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
      const { revision, data } = await read(),
        p = data.projects[0];
      const starts = p.rootTasks.map((t) => t.start);
      console.log({ format, revision, starts });
      assert.equal(revision, 4);
      assert.deepEqual(starts, ["2027-01-29", "2027-02-16", "", ""]);
      assert.deepEqual(p.studio.order, [..."abdc"]);
    },
  );
