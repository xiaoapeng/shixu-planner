import { studio } from "./studio-wb-fixture.mjs";
import assert from "node:assert/strict";
import { mock } from "node:test";
const old = "2026-12-30",
  next = "2026-12-31",
  after = "2027-01-01";
const stamp = Date.parse(old + "T23:59:55+08:00");
for (const frozen of [true, false])
  for (const late of [true, false])
    for (const amount of [0.6, 0.61]) {
      mock.timers.enable({ apis: ["Date"], now: stamp });
      try {
        await studio(
          (p, data) => {
            p.from = "2026-12-01";
            if (frozen) p.freezeUntil = late ? "2026-12-29" : old;
            Object.assign(p.rootTasks[0], {
              owner: "p0",
              start: late ? "2026-12-29" : old,
              profile: [0, 0.4],
            });
            data.projects.push({
              ...p,
              id: "q",
              name: "外部",
              freezeUntil: undefined,
              rootTasks: [
                {
                  ...p.rootTasks[1],
                  id: "ext",
                  owner: "p2",
                  start: late ? old : next,
                  days: amount,
                  rate: amount,
                },
              ],
            });
          },
          async ({ page, btn, dialog, row, read, rebase, openStudio }) => {
            await page.clock.setFixedTime(new Date(stamp));
            const initial = await read();
            await row("a").locator(".studioOwner").click();
            const who = btn("分给周宁");
            await who.getByText(/保留原排期|无法分配/).waitFor();
            console.log({ frozen, late, amount, label: await who.innerText() });
            const text = await dialog.locator(".studioPanelBody").innerText();
            assert.ok(text.includes("首个投入日 " + (late ? old : next)));
            assert.ok(
              (await who.innerText()).includes(
                amount === 0.6 ? "余 0.4 人日" : "余 0.39 人日",
              ),
            );
            if (amount > 0.6) {
              assert.ok(await who.isDisabled());
              assert.ok((await who.innerText()).includes(late ? old : next));
              assert.equal((await read()).revision, 2);
              return;
            }
            await who.click();
            mock.timers.setTime(stamp + 10000);
            await page.clock.setFixedTime(new Date(Date.now()));
            await rebase();
            if (late) {
              assert.ok(await btn("预览更改").isDisabled());
              assert.match(await dialog.innerText(), /历史投入|今天以前/);
              assert.equal((await read()).revision, 2);
              return;
            }
            await btn("预览更改").click();
            await btn("确认保存").click();
            await dialog.waitFor({ state: "hidden" });
            await page.reload();
            await openStudio();
            await row("a").locator(".studioName").click();
            const latest = await read();
            assert.equal(latest.revision, 3);
            assert.deepEqual(latest.data.projects[1], initial.data.projects[1]);
            assert.deepEqual(latest.data.projects[0].rootTasks[0], {
              ...initial.data.projects[0].rootTasks[0],
              owner: "p2",
            });
            assert.equal(
              await dialog
                .locator('.studioBalance [title^="' + next + '"]')
                .getAttribute("title"),
              next + " 剩余 0 人日",
            );
            await btn("下月").click();
            assert.equal(
              await dialog
                .locator('.studioBalance [title^="' + after + '"]')
                .getAttribute("title"),
              after + " 剩余 0.4 人日",
            );
          },
        );
      } finally {
        mock.timers.reset();
      }
    }
