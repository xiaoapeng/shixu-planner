import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { studio } from "../qa/studio-wb-fixture.mjs";

const day = "2027-01-04";
const before = Date.parse(day + "T23:59:40+08:00");
for (const [label, lostWrite] of [
  ["普通手工补录可跨日重做", 0],
  ["补读联动保存回执后可撤销，不能跨日重做", 1],
  ["补读撤销回执后不能跨日重做联动顺延", 2],
]) {
  test(label, async (t) => {
    mock.timers.enable({ apis: ["Date"], now: before });
    t.after(() => mock.timers.reset());
    await studio(
      (project) => {
        project.rootTasks = project.rootTasks.slice(0, 2);
        const [a, b] = project.rootTasks;
        Object.assign(a, { start: day, owner: "p1", rate: 0.5 });
        Object.assign(b, { start: day, owner: "p2" });
      },
      async ({ page, btn, read }) => {
        await page.clock.setFixedTime(new Date(before));
        await btn("退出沉浸排期").click();
        await btn("特性树", page).click();
        const original = await read();
        const writes = [];
        let offline = false;
        await page.route("**/api/plan", async (route) => {
          const body = route.request().postDataJSON();
          if (offline && ["read", "poll"].includes(body.op))
            return route.abort();
          if (body.op !== "save") return route.continue();
          writes.push(body.studioDay);
          if (writes.length !== lostWrite) return route.continue();
          // The server committed, but the response and verification read fail.
          offline = true;
          assert.equal((await route.fetch()).status(), 200);
          return route.abort();
        });
        async function midnight() {
          mock.timers.setTime(before + 23000);
          await page.clock.setFixedTime(new Date(Date.now()));
        }
        async function reconnect() {
          const toast = page.locator(".toast");
          await toast.filter({ hasText: /无法确认保存结果/ }).waitFor();
          await midnight();
          offline = false;
          await page.evaluate(() => window.dispatchEvent(new Event("focus")));
          await toast.filter({ hasText: /已核对/ }).waitFor();
        }

        await page.locator('[data-tree-id="b"] .childName').click();
        const editor = page.locator("dialog[open]");
        if (lostWrite) {
          await btn("依赖", editor).click();
          await editor.getByLabel("添加前置项").selectOption("a");
          await btn("保存", editor).click();
          await page.locator(".impact").getByText(/同时顺延/).first().click();
          await btn("保存并顺延 1 项", page).click();
        } else {
          await editor.getByLabel("开始日期（选填）").fill("2027-01-01");
          await btn("保存", editor).click();
        }
        if (lostWrite === 1) await reconnect();
        await editor.waitFor({ state: "hidden" });
        const saved = await read();
        assert.equal(saved.revision, 3);
        assert.equal(
          saved.data.projects[0].rootTasks[1].start,
          lostWrite ? "2027-01-06" : "2027-01-01",
        );
        await btn("撤销", page).click();
        if (lostWrite === 2) await reconnect();
        await btn("重做", page).waitFor();
        const undone = await read();
        assert.equal(undone.revision, 4);
        assert.deepEqual(undone.data, original.data);
        assert.deepEqual(writes, [lostWrite ? day : undefined, undefined]);

        if (!lostWrite) await midnight();
        await btn("重做", page).click();
        const toast = page.locator(".toast");
        await toast
          .filter({ hasText: /重做上次修改.*已保存|日期已更新/ })
          .waitFor();
        const latest = await read();
        assert.equal(latest.revision, lostWrite ? 4 : 5);
        assert.deepEqual(latest.data, lostWrite ? undone.data : saved.data);
        assert.equal(writes.length, lostWrite ? 2 : 3);
        if (lostWrite) {
          assert.match(await toast.innerText(), /无法重做.*重新试排/);
          assert.equal(await btn("重做上次修改", page).count(), 0);
        } else assert.equal(writes[2], undefined);
      },
      day,
    );
  });
}
