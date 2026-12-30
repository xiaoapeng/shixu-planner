import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
import { schedule } from "../../src/domain/plan.ts";
const [thu, fri, sat, sun] = [4, 5, 6, 7].map((i) => "2027-02-0" + i);
const failures = [];
for (const makeup of [false, true])
  for (const extra of [0, 0.01])
    await studio(
      (p, data) => {
        p.from = "2027-02-01";
        const [a, b, c] = p.rootTasks;
        Object.assign(a, { owner: "p2", days: 1 });
        Object.assign(b, {
          owner: "p2",
          days: 0.35,
          predecessors: [{ id: "a", lag: 0 }],
          phaseDeadline: { id: "outer", advance: 1 },
        });
        data.projects.push({
          ...p,
          id: "q",
          name: "外部验收",
          to: sun,
          phases: [{ id: "outer", name: "结项", date: p.from, color: 0 }],
          rootTasks: [
            {
              ...c,
              id: "support",
              owner: "p2",
              days: 0.65,
              rate: 0.65,
              start: fri,
            },
          ],
        });
        p.studio = { order: [..."abcd"], fixed: [], batches: [["a", "b"]] };
      },
      async ({ read, save, rebase, btn, dialog, row, page, openStudio }) => {
        await row("a").locator(".studioName").click();
        await dialog.getByLabel("批次起点").fill(thu);
        await btn("确认落位").click();
        const other = await read();
        other.data.calendar[sat] = makeup;
        const support = other.data.projects[1].rootTasks[0];
        support.rate = support.days = Number((0.65 + extra).toFixed(2));
        other.data.projects[1].name += "改期";
        await save(other.data);
        const before = await read();
        await rebase();
        const expected = makeup || !extra;
        const ready = await btn("预览更改").isEnabled();
        console.log(
          { makeup, extra, ready },
          (await dialog.innerText())
            .split("\n")
            .filter((x) => /第 1 步/.test(x)),
        );
        assert.equal((await read()).revision, before.revision);
        if (ready !== expected) {
          failures.push({ makeup, extra, ready });
          return;
        }
        if (!ready) {
          assert.match(await dialog.innerText(), /第 1 步未完成/);
          return;
        }
        await btn("预览更改").click();
        await btn("确认保存").click();
        await dialog.waitFor({ state: "hidden" });
        await page.reload();
        await openStudio();
        const latest = await read();
        assert.deepEqual(latest.data.projects[1], before.data.projects[1]);
        const [a, b] = latest.data.projects[0].rootTasks;
        assert.equal(a.start, thu);
        assert.deepEqual(
          schedule(b, latest.data.calendar).slots.map((x) => [x.day, x.load]),
          extra
            ? [
                [fri, 0.34],
                [sat, 0.01],
              ]
            : [[fri, 0.35]],
        );
        assert.equal(
          await row("b").locator(".studioDeadline").getAttribute("title"),
          "阶段截止 " + (makeup ? sat : fri),
        );
      },
    );
assert.deepEqual(failures, []);
