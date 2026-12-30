import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const fri = "2027-01-29",
  sat = "2027-01-30",
  mon = "2027-02-01";
for (const reload of [true, false])
  for (const extra of [false, true])
    await studio(
      (p, data) => {
        p.from = fri;
        Object.assign(p.rootTasks[0], { owner: "p2", rate: 0.2, days: 0.7 });
        data.projects.push({
          ...p,
          id: "q",
          name: "外部",
          rootTasks: [
            {
              ...p.rootTasks[1],
              id: "ext",
              start: sat,
              owner: "p2",
              rate: 0.79,
              days: 0.79,
            },
          ],
        });
      },
      async ({ row, btn, page, dialog, read, save, openStudio }) => {
        let pending;
        await page.route("**/api/plan", (route) => {
          const q = route.request(),
            data = q.postDataJSON();
          if (!pending && data.op === "save") {
            pending = { data, url: q.url() };
            return route.abort("failed");
          }
          return route.continue();
        });
        const submit = async () => {
          await btn("预览更改").click();
          await btn("确认保存").click();
        };
        await row("a").locator(".studioOwner").click();
        await btn("设为固定投入").click();
        await dialog.getByLabel("固定开始日期").fill(fri);
        await dialog.getByLabel("固定结束日期").fill(mon);
        await dialog.getByLabel("每工作日投入（人日）").fill("0.2");
        await btn("应用固定投入").click();
        await submit();
        await dialog.locator("[data-save-pending=true]").waitFor();
        await page.keyboard.press("Escape");
        await row("a").locator(".studioFixed").click();
        await btn("退回待分配").click();
        if (reload) {
          await btn("退出沉浸排期").click();
          await btn("保留并退出").click();
          await page.reload();
          await openStudio();
          await row("a").waitFor();
        }
        const res = await page.request.post(pending.url, {
          headers: { origin: new URL(pending.url).origin, "x-shixu": "1" },
          data: pending.data,
        });
        assert.equal(res.status(), 200);
        const refresh = () =>
          page.evaluate(() => window.dispatchEvent(new Event("focus")));
        await refresh();
        await dialog.getByText(/上次提交已保存，请核对后续修改/).waitFor();
        const data = (await read()).data;
        if (extra) data.calendar[sat] = true;
        else data.projects[1].name += "改名";
        await save(data);
        await refresh();
        await dialog
          .locator(".studioFlash")
          .filter({ hasText: /V3.*V4/ })
          .waitFor();
        const review = async () => {
          await btn("核对新版本").click();
          await btn("重算并核对").click();
        };
        await review();
        const saved = await read();
        assert.equal(saved.revision, 4);
        assert.equal(
          saved.data.projects[0].rootTasks[0].days,
          extra ? 0.6 : 0.4,
        );
        console.log({
          reload,
          extra,
          status: (await dialog.innerText())
            .split("\n")
            .filter((x) => /未完成|后续草稿|没有待保存/.test(x)),
        });
        if (extra) {
          assert.match(await dialog.innerText(), /第 2 步未完成/);
          await page.keyboard.press("Escape");
          await btn("撤销").click();
          assert.ok(await btn("撤销").isDisabled());
          await review();
          assert.ok(await btn("预览更改").isDisabled());
          await row("a").locator(".studioFixed").click();
          await btn("退回待分配").click();
        }
        await submit();
        await dialog.waitFor({ state: "hidden" });
        await page.reload();
        const latest = await read(),
          p = latest.data.projects[0];
        assert.equal(latest.revision, 5);
        assert.deepEqual(latest.data.projects[1], saved.data.projects[1]);
        assert.equal(p.studio.fixed.length, 0);
        assert.deepEqual(p.rootTasks[0], {
          ...saved.data.projects[0].rootTasks[0],
          owner: "",
          start: "",
        });
      },
    );
