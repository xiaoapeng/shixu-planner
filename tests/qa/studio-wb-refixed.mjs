import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
import { schedule } from "../../src/domain/plan.ts";
const fri = "2027-01-29",
  sat = "2027-01-30",
  sun = "2027-01-31",
  mon = "2027-02-01",
  tue = "2027-02-02";
for (const changed of [false, true])
  for (const locked of [false, true])
    await studio(
      (p, data) => {
        Object.assign(p.rootTasks[0], { owner: "p2", days: 0.2 });
        const duty = {
          ...p.rootTasks[1],
          id: "duty",
          name: "值守",
          owner: "p2",
          days: 1.2,
          rate: 0.6,
          start: fri,
        };
        data.projects.push({
          ...p,
          id: "q",
          name: "外部",
          studio: {
            order: ["duty"],
            batches: [],
            fixed: [{ id: "duty", from: fri, to: mon, rate: 0.6 }],
          },
          rootTasks: [duty],
        });
        p.studio = { order: [..."abcd"], batches: [["a"]], fixed: [] };
      },
      async ({ read, row, dialog, btn, rebase, save, page, openStudio }) => {
        await row("a").locator(".studioName").click();
        await dialog.getByLabel("批次起点").fill(sat);
        await btn("确认落位").click();
        const latest = await read();
        if (changed)
          latest.data.calendar = { [sat]: true, [mon]: false, [sun]: true };
        if (locked) latest.data.projects[0].freezeUntil = sun;
        latest.data.projects[1].name += "更新";
        await save(latest.data);
        const saved = await read();
        assert.equal(
          saved.data.projects[1].rootTasks[0].days,
          changed ? 1.8 : 1.2,
        );
        await rebase();
        assert.equal((await read()).revision, saved.revision);
        const expected = changed ? (locked ? tue : sat) : mon;
        await btn("预览更改").click();
        const text = await dialog.locator(".studioPanelBody").innerText();
        console.log({ changed, locked, expected }, text);
        assert.ok(text.includes(expected));
        await btn("确认保存").click();
        await dialog.waitFor({ state: "hidden" });
        await page.reload();
        await openStudio();
        await row("a").waitFor();
        const after = await read();
        assert.equal(after.revision, saved.revision + 1);
        assert.deepEqual(after.data.projects[1], saved.data.projects[1]);
        const task = after.data.projects[0].rootTasks[0];
        assert.deepEqual(schedule(task, after.data.calendar).slots, [
          { day: expected, load: 0.2 },
        ]);
        assert.equal(task.start, expected);
      },
    );
