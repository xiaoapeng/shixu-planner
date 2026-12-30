import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const old = "2027-01-29",
  mon = "2027-02-01",
  tue = "2027-02-02",
  wed = "2027-02-03",
  thu = "2027-02-04";
const rate = 0.8;
for (const intervention of ["capacity", "calendar", "cancel"])
  for (const adjust of [false, true])
    await studio(
      (p, data) => {
        const [a, b] = p.rootTasks;
        Object.assign(a, { owner: "p2", start: old });
        data.calendar = adjust ? { [wed]: false } : {};
        data.projects.push({
          ...p,
          id: "q",
          name: "联动项目",
          rootTasks: [
            {
              ...b,
              id: "other",
              name: "外部验收",
              owner: "p0",
              start: mon,
              days: 0.2,
              rate: 0.2,
              predecessors: [{ id: "a", lag: 0 }],
            },
          ],
        });
        data.projects.push({
          ...p,
          id: "r",
          name: "值守项目",
          rootTasks: [
            {
              ...b,
              id: "duty",
              name: "值守",
              owner: "p0",
              start: tue,
              days: rate,
              rate,
            },
          ],
          studio: {
            order: ["duty"],
            fixed: [{ id: "duty", from: tue, to: tue, rate }],
            batches: [],
          },
        });
      },
      async ({ row, read, btn, page, dialog, openStudio, save }) => {
        let before = await read();
        await row("a").locator(".studioBar").press("ArrowRight");
        await btn("预览更改").click();
        await btn("确认保存").click();
        const impact = page.locator(".impact");
        await impact.waitFor();
        const summary = await impact.innerText();
        console.log({ rate, adjust }, summary.slice(-320));
        assert.equal((await read()).revision, before.revision);
        const other = structuredClone(before.data);
        if (intervention === "calendar") {
          other.calendar[tue] = false;
          other.projects[2].studio.fixed = [];
          other.projects[2].rootTasks[0].start = thu;
        } else other.people[0].windows = [{ from: tue, to: tue, rate: 0.99 }];
        await save(other);
        before = await read();
        await btn("保存并顺延 1 项", page).click();
        await impact.waitFor({ state: "hidden" });
        await btn("核对新版本").click();
        assert.deepEqual((await read()).data, before.data);
        await btn("重算并核对").click();
        await btn("预览更改").click();
        await btn("确认保存").click();
        await impact.waitFor();
        const updated = adjust ? thu : wed;
        const revised = await impact.innerText();
        console.log(intervention, revised.slice(-205));
        assert.ok(revised.includes(updated));
        assert.equal((await read()).revision, before.revision);
        if (intervention === "cancel") {
          await page.keyboard.press("Escape");
          await impact.waitFor({ state: "hidden" });
          assert.deepEqual((await read()).data, before.data);
          return;
        }
        await btn("保存并顺延 1 项", page).click();
        await dialog.waitFor({ state: "hidden" });
        const final = await read();
        assert.equal(final.revision, before.revision + 1);
        const expected = structuredClone(before.data);
        expected.projects[0].rootTasks[0].start = mon;
        expected.projects[0].studio = {
          order: [..."abcd"],
          fixed: [],
          batches: [],
        };
        expected.projects[1].rootTasks[0].start = updated;
        assert.deepEqual(final.data, expected);
        await page.reload();
        await openStudio();
        await row("a").waitFor();
        assert.deepEqual((await read()).data, expected);
      },
    );
