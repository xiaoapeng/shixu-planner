import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
for (const mode of ["branch", "retain"])
  await studio(
    (p) => {
      p.from = "2027-01-04";
      Object.assign(p.rootTasks[0], { owner: "p2", start: "2027-01-29" });
      p.rootTasks[1].owner = "p0";
      p.rootTasks.push({ ...p.rootTasks[1], id: "e", name: "任务e" });
      p.studio = {
        order: [..."abcde"],
        batches: [["a"], ["b"], ["e"]],
        fixed: [],
      };
    },
    async ({ row, btn, dialog, openStudio, page, read, save, rebase }) => {
      const choose = (id) => row(id).locator(".studioName").click();
      const field = dialog.getByLabel("批次起点");
      const fix = async (id, typed, start, end) => {
        await choose(id);
        await field.fill(typed);
        await btn("单项操作").click();
        await btn("将本项设为固定投入").click();
        await dialog.getByLabel("固定开始日期").fill(start);
        await dialog.getByLabel("固定结束日期").fill(end);
        await btn("应用固定投入").click();
      };
      const reopen = async () => {
        await btn("退出沉浸排期").click();
        await btn("保留并退出").click();
        await dialog.waitFor({ state: "hidden" });
        await page.reload();
        await openStudio();
        await row("a").waitFor();
      };
      const state = () =>
        page.evaluate(() => {
          const k = Object.keys(sessionStorage).find(
            (k) => k.startsWith("sx-studio-") && !k.endsWith(":hints"),
          );
          const m = JSON.parse(sessionStorage.getItem(k));
          return [
            m?.revision,
            m?.undoFrom ?? 0,
            m?.attempts?.length ?? 0,
            m?.actions.map((a) => a.kind),
          ];
        });
      const rank = (direction) =>
        row("c")
          .locator(".studioRank")
          .press("Arrow" + direction);
      await rank("Down");
      await fix("b", "", "2027-01-11", "2027-01-12");
      for (let i = 0; i < 31; i++) await rank(i % 2 ? "Down" : "Up");
      await choose("a");
      await field.fill("2027-02-04");
      await btn("整体平移").click();
      const data = (await read()).data;
      data.calendar["2027-01-30"] = true;
      await save(data);
      await rebase();
      await reopen();
      console.log(mode, "compressed", await state());
      assert.deepEqual(await state(), [3, 1, 0, ["fix", "move"]]);
      await btn("撤销").click();
      assert.ok(await btn("撤销").isDisabled());
      await btn("重做").click();
      let pending;
      await page.route("**/api/plan", (route) => {
        const body = route.request().postDataJSON();
        if (body.op === "save" && !pending) {
          pending = { url: route.request().url(), data: body };
          return route.abort("failed");
        }
        return route.continue();
      });
      await btn("预览更改").click();
      await btn("确认保存").click();
      await dialog.locator("[data-save-pending=true]").waitFor();
      await page.keyboard.press("Escape");
      if (mode === "branch") {
        await btn("撤销").click();
        assert.ok(await btn("撤销").isDisabled());
      }
      await fix("e", "2027-02-16", "2027-01-14", "2027-01-15");
      await reopen();
      console.log(mode, "pending", await state());
      await btn("撤销").click();
      await choose("e");
      assert.equal(await field.inputValue(), "2027-02-16");
      assert.equal(await btn("撤销").isEnabled(), mode !== "branch");
      await btn("重做").click();
      const response = await page.request.post(pending.url, {
        headers: { origin: new URL(pending.url).origin, "x-shixu": "1" },
        data: pending.data,
      });
      assert.equal(response.status(), 200);
      await rebase();
      if (mode === "branch") await btn("保留已保存的操作并重算").click();
      console.log(mode, "reconciled", await state());
      assert.deepEqual(await state(), [4, 0, 0, ["fix"]]);
      await reopen();
      await btn("撤销").click();
      assert.ok(await btn("撤销").isDisabled());
      await choose("e");
      assert.equal(await field.inputValue(), "2027-02-16");
      await btn("重做").click();
      await btn("撤销").click();
      await choose("e");
      assert.equal(await field.inputValue(), "2027-02-16");
      await btn("确认落位").click();
      await btn("预览更改").click();
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
      const latest = await read(),
        p = latest.data.projects[0];
      assert.equal(latest.revision, 5);
      assert.equal(p.rootTasks[0].start, "2027-02-04");
      assert.equal(p.rootTasks[4].start, "2027-02-16");
      assert.deepEqual(
        p.studio.fixed.map((f) => f.id),
        ["b"],
      );
      console.log(
        mode,
        "saved",
        latest.revision,
        p.rootTasks.map((t) => t.start),
        p.studio.fixed.map((f) => f.id),
      );
    },
  );
