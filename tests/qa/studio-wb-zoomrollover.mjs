import assert from "node:assert/strict";
import { mock } from "node:test";
import { studio } from "./studio-wb-fixture.mjs";
import { today } from "../../src/runtime.ts";
import { schedule } from "../../src/domain/plan.ts";
for (const [day, next] of [
  ["2027-12-31", "2028-01-01"],
  ["2028-02-29", "2028-03-01"],
]) {
  const midnight = Date.parse(next + "T00:00:00+08:00");
  mock.timers.enable({ apis: ["Date"], now: midnight - 5000 });
  try {
    await studio(
      (p, data) => {
        p.from = day.slice(0, 7) + "-01";
        p.to = next.slice(0, 7) + "-31";
        p.phases = [
          { id: "s1", date: p.from, name: "研发", color: 1 },
          { id: "s2", date: next, name: "上线", color: 2 },
        ];
        p.marks = [{ id: "m1", date: next, name: "移交", color: 0 }];
        data.calendar[next] = true;
        const [a, b] = p.rootTasks;
        Object.assign(a, { owner: "p2", days: 0.85 });
        Object.assign(b, {
          owner: "p0",
          start: next,
          predecessors: [{ id: "a", lag: 0 }],
        });
        data.projects.push({
          ...p,
          id: "q",
          name: "外部",
          phases: [],
          marks: [],
          rootTasks: [
            {
              ...a,
              id: "ext",
              name: "外部占用",
              start: next,
              days: 0.75,
              profile: [0.6, 0.15],
            },
          ],
        });
        p.studio = { order: [..."abcd"], fixed: [], batches: [["a"], ["b"]] };
      },
      async ({ page, dialog, btn, row, read, openStudio }) => {
        await page.clock.setFixedTime(new Date(Date.now()));
        assert.equal(today(), day);
        await row("c").locator(".studioRank").press("ArrowDown");
        const choose = () => row("a").locator(".studioName").click();
        await choose();
        const input = dialog.getByLabel("批次起点");
        await input.fill("");
        await input.fill(day);
        if (process.env.STUDIO_ROLL_RELOAD) {
          await btn("退出沉浸排期").click();
          await btn("保留并退出").click();
          await dialog.waitFor({ state: "hidden" });
          await page.reload();
          await openStudio();
          await choose();
          assert.equal(await input.inputValue(), day);
        }
        await btn("全局").click();
        const tip = dialog.locator("[data-studio-zoom]").last();
        await tip.press("Enter");
        mock.timers.setTime(midnight + 5000);
        await page.clock.setFixedTime(new Date(Date.now()));
        await page.evaluate(() => window.dispatchEvent(new Event("focus")));
        await btn("核对新版本").waitFor();
        assert.equal(today(), next);
        assert.ok(await input.isDisabled());
        await page.keyboard.press("Enter");
        assert.equal(await input.inputValue(), day);
        assert.ok(await btn("预览更改").isDisabled());
        await btn("核对新版本").click();
        await btn("重算并核对").click();
        await choose();
        assert.equal(await input.inputValue(), day);
        await btn("确认落位").click();
        await btn("预览更改").click();
        const repeat = !!process.env.STUDIO_ROLL_REPEAT;
        if (repeat) {
          await btn("确认保存").focus();
          await page.keyboard.down("Enter");
        } else await btn("确认保存").click();
        const impact = page.locator(".impact");
        await impact.waitFor();
        if (repeat) {
          const active = () =>
            page.evaluate(() => [
              document.activeElement.tagName,
              document.activeElement.ariaLabel,
              document.activeElement.innerText?.slice(0, 30),
            ]);
          const before = await active();
          await page.keyboard.down("Enter");
          await page.keyboard.down("Enter");
          await page.keyboard.up("Enter");
          await page.evaluate(
            () =>
              new Promise((r) =>
                requestAnimationFrame(() => requestAnimationFrame(r)),
              ),
          );
          console.log({
            before,
            after: await active(),
            impact: await impact.isVisible(),
            revision: (await read()).revision,
          });
          assert.equal((await read()).revision, 2);
          assert.ok(await impact.isVisible());
        }
        await btn("保存并顺延 1 项", page).click();
        await dialog.waitFor({ state: "hidden" });
        const latest = await read(),
          p = latest.data.projects[0];
        const [a, b] = p.rootTasks;
        const slots = schedule(a, latest.data.calendar).slots;
        console.log({
          day,
          next,
          slots,
          b: b.start,
          revision: latest.revision,
        });
        assert.equal(a.start, next);
        assert.deepEqual(
          slots.map((s) => s.load),
          [0.4, 0.45],
        );
        assert.ok(b.start > slots.at(-1).day);
        assert.deepEqual(p.studio.order, [..."abdc"]);
        assert.equal(latest.revision, 3);
        assert.deepEqual(
          latest.data.projects[1].rootTasks[0].profile,
          [0.6, 0.15],
        );
      },
      day,
    );
  } finally {
    mock.timers.reset();
  }
}
