import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const dates = { a: "2027-01-29", c: "2027-01-14", e: "2027-02-18" };
const expected = { ...dates, a: "2027-02-01" };
const failed = [];
for (const blank of [false, true])
  for (const order of ["ace", "aec", "cae", "cea", "eac", "eca"])
    await studio(
      (p, data) => {
        p.from = "2027-01-04";
        p.rootTasks.push({ ...p.rootTasks[3], id: "e", name: "任务e" });
        p.rootTasks[2].owner = "p2";
        data.projects.push({
          ...p,
          id: "q",
          name: "外部",
          rootTasks: [
            { ...p.rootTasks[3], id: "ext", owner: "p0", start: dates.a },
          ],
        });
      },
      async ({ btn, row, dialog, read, openStudio, page }) => {
        const before = await read();
        const field = dialog.getByLabel("批次起点");
        const focus = (id) => row(id).locator(".studioName").click();
        await focus("c");
        await field.fill(blank ? "" : dates.c);
        await row("c").locator(".studioPick").click();
        for (const id of ["e", "a"])
          await row(id)
            .locator(".studioPick")
            .click({ modifiers: ["Meta"] });
        const person = btn("分给林晓");
        await person.getByText(/预计|可先分人/).waitFor();
        await person.click();
        for (const id of "aec") {
          await focus(id);
          await field.fill(dates[id]);
        }
        const fields = {};
        for (const id of order) {
          await focus(id);
          fields[id] = await field.inputValue();
          if (!fields[id]) break;
          await btn("确认落位").click();
          if (id === order[0]) {
            await btn("撤销").click();
            await btn("重做").click();
          }
        }
        assert.equal((await read()).revision, before.revision);
        await btn("预览更改").click();
        await btn("确认保存").click();
        await dialog.waitFor({ state: "hidden" });
        await page.reload();
        await openStudio();
        await row("a").waitFor();
        const final = await read();
        assert.deepEqual(final.data.projects[1], before.data.projects[1]);
        const actual = Object.fromEntries(
          final.data.projects[0].rootTasks
            .filter((t) => t.id in dates)
            .map((t) => [t.id, t.start]),
        );
        const ok = Object.keys(dates).every(
          (id) => dates[id] === fields[id] && expected[id] === actual[id],
        );
        console.log({ order, blank, fields, actual, ok });
        if (!ok) failed.push({ order, blank });
      },
    );
assert.deepEqual(failed, []);
