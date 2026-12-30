import { studio } from "./studio-wb-fixture.mjs";
import assert from "node:assert/strict";
const mon = "2027-01-04",
  tue = "2027-01-05",
  wed = "2027-01-06",
  thu = "2027-01-07";
for (const reload of [true, false])
  for (const off of [true, false])
    await studio(
      (p, data) => {
        p.from = mon;
        const [a, b, c, d] = p.rootTasks;
        Object.assign(a, { owner: "p0", days: 0.4 });
        Object.assign(c, { owner: "p2", start: mon, days: 0.55, rate: 0.55 });
        Object.assign(d, { owner: "p2", days: 0.45 });
        data.projects.push({
          ...p,
          id: "q",
          name: "外部",
          rootTasks: [
            {
              ...b,
              id: "ext",
              owner: "p2",
              start: tue,
              days: 0.45,
              rate: 0.45,
            },
            {
              ...b,
              id: "duty",
              owner: "p2",
              start: wed,
              days: 0.75,
              rate: 0.75,
            },
          ],
        });
      },
      async ({ page, row, dialog, btn, openStudio, read, save }) => {
        let pending;
        await page.route("**/api/plan", (route) => {
          const req = route.request(),
            data = req.postDataJSON();
          if (data.op === "save" && !pending) {
            pending = { url: req.url(), data };
            return route.abort("failed");
          }
          return route.continue();
        });
        const place = async (id, day) => {
          await row(id).locator(".studioName").click();
          await dialog.getByLabel("批次起点").fill(day);
          await btn("确认落位").click();
        };
        const submit = async () => {
          await btn("预览更改").click();
          await btn("确认保存").click();
        };
        await place("a", thu);
        await submit();
        await dialog.locator("[data-save-pending=true]").waitFor();
        await page.keyboard.press("Escape");
        await place("d", wed);
        await row("c").locator(".studioBar").press("ArrowRight");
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
        const refresh = async () =>
          page.evaluate(() => window.dispatchEvent(new Event("focus")));
        await refresh();
        await dialog.getByText(/上次提交已保存，请核对后续修改/).waitFor();
        const data = (await read()).data;
        if (off) data.calendar[mon] = false;
        data.projects[1].rootTasks[1].days =
          data.projects[1].rootTasks[1].rate = 0.9;
        await save(data);
        await refresh();
        await dialog
          .locator(".studioFlash")
          .filter({ hasText: /V3.*V4/ })
          .waitFor();
        await btn("核对新版本").click();
        await btn("重算并核对").click();
        let n = 0;
        while ((await btn("撤销").isEnabled()) && n < 5) {
          await btn("撤销").click();
          n++;
        }
        console.log({ reload, off, n });
        assert.equal(n, off ? 1 : 2);
        assert.ok(await btn("预览更改").isDisabled());
        for (let i = 0; i < n; i++) await btn("重做").click();
        await submit();
        await dialog.waitFor({ state: "hidden" });
        await page.reload();
        const latest = await read();
        assert.equal(latest.revision, 5);
        assert.deepEqual(latest.data.projects[1], data.projects[1]);
        const [a, , c, d] = latest.data.projects[0].rootTasks;
        assert.deepEqual(a, data.projects[0].rootTasks[0]);
        assert.equal(c.start, off ? mon : tue);
        assert.equal(d.start, wed);
        assert.equal(d.profile[0], 0.1);
      },
    );
