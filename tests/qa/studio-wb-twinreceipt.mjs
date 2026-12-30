import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
import { schedule } from "../../src/domain/plan.ts";
const distinct = process.env.STUDIO_DISTINCT === "1";
const from = "2027-01-29";
for (const winner of [0, 1])
  for (const reload of [0, 1, 2])
    await studio(
      (p, data) => {
        p.from = from;
        Object.assign(p.rootTasks[0], { owner: "p2", days: 0.68 });
        data.projects.push({
          ...p,
          id: "q",
          name: "外部",
          rootTasks: [
            { ...p.rootTasks[0], id: "ext", start: from, days: 0.63 },
          ],
        });
      },
      async ({ page, read }) => {
        const wait = page.context().waitForEvent("page", { timeout: 5000 });
        await page.evaluate(() => {
          window.open("about:blank", "_blank", "noopener");
        });
        const other = await wait;
        other.setDefaultTimeout(6500);
        await other.clock.setFixedTime(new Date("2026-12-30T04:00:00Z"));
        await other.goto(page.url());
        const tabs = [page, other],
          pending = [];
        const editors = tabs.map((tab) => {
          const dialog = tab.getByRole("dialog", {
            name: "沉浸排期",
            exact: true,
          });
          const btn = (name) =>
            dialog.getByRole("button", { name, exact: true });
          const open = async () => {
            if (process.env.WB_MOBILE === "1")
              await tab
                .getByRole("button", { name: "排期工具", exact: true })
                .tap();
            await tab
              .getByRole("button", { name: "沉浸排期", exact: true })
              .click();
          };
          return { tab, dialog, btn, open };
        });
        await editors[1].open();
        for (const [i, { tab, dialog, btn, open }] of editors.entries()) {
          await tab.route("**/api/plan", (route) => {
            const req = route.request(),
              data = req.postDataJSON();
            if (data.op !== "save") return route.continue();
            pending[i] = { data, url: req.url() };
            return route.abort("failed");
          });
          const rank = dialog.locator('[data-studio-task="c"] .studioRank');
          if (i && distinct) await rank.press("ArrowDown");
          await dialog.locator('[data-studio-task="a"] .studioName').click();
          await btn("确认落位").click();
          if (i && distinct) await rank.press("ArrowUp");
          await btn("预览更改").click();
          await btn("确认保存").click();
          await dialog.locator("[data-save-pending=true]").waitFor();
          await tab.keyboard.press("Escape");
          for (let n = 0; n < (i && distinct ? 3 : 1); n++)
            await btn("撤销").click();
          if (reload === i || reload === 2) {
            await btn("退出沉浸排期").click();
            await btn("保留并退出").click();
            await tab.reload();
            await open();
            await dialog
              .getByText(/保存待核对/)
              .first()
              .waitFor();
          }
        }
        assert.deepEqual(pending[0].data.data, pending[1].data.data);
        assert.notEqual(pending[0].data.writeId, pending[1].data.writeId);
        for (const i of [winner, 1 - winner]) {
          const { url, data } = pending[i];
          const res = await tabs[i].request.post(url, {
            headers: { origin: new URL(url).origin, "x-shixu": "1" },
            data,
          });
          assert.equal(res.status(), i === winner ? 200 : 409);
        }
        for (const [i, { tab, dialog, btn }] of editors.entries()) {
          await tab.evaluate(() => window.dispatchEvent(new Event("focus")));
          await btn("核对新版本").click();
          await btn("重算并核对").click();
          const confirm = btn("保留已保存的操作并重算");
          const confirmed = await confirm.isVisible();
          console.log({ i, winner, reload, confirmed });
          assert.equal(confirmed, i === winner);
          if (confirmed) {
            const message = await dialog
              .locator(".studioPanelBody")
              .innerText();
            const steps = message.match(/第 \d+ 步/g);
            console.log({ steps });
            assert.equal(steps?.length, i && distinct ? 3 : 1);
            await confirm.click();
          }
          await dialog
            .getByText(/没有待保存的调整/)
            .first()
            .waitFor();
          assert.ok(await btn("撤销").isDisabled());
        }
        const latest = await read();
        assert.equal(latest.revision, 3);
        assert.equal(latest.confirmedWrite, pending[winner].data.writeId);
        assert.deepEqual(
          schedule(latest.data.projects[0].rootTasks[0], {}).slots.map(
            (v) => v.load,
          ),
          [0.37, 0.31],
        );
        await other.close();
      },
    );
