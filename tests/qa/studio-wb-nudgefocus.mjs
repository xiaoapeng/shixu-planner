import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const failed = [];
for (const ghost of [false, true])
  for (const full of [false, true])
    for (const focus of ["a", "d"])
      await studio(
        (p, data) => {
          p.from = "2027-01-04";
          p.rootTasks[0].owner = "p2";
          Object.assign(
            p.rootTasks[3],
            ghost ? { owner: "p2" } : { owner: "p0", start: "2027-03-15" },
          );
          data.projects.push({
            ...p,
            id: "q",
            name: "外部",
            rootTasks: [
              {
                ...p.rootTasks[2],
                id: "ext",
                owner: "p2",
                start: p.from,
                days: full ? 5 : 0.4,
              },
            ],
          });
          p.studio = { order: [..."abcd"], batches: [["a"], ["d"]], fixed: [] };
        },
        async ({ row, btn, dialog, read, page }) => {
          const a = row("a");
          await row(focus).locator(".studioName").click();
          const handle = a.locator(".studioHandle");
          const active = () =>
            handle.evaluate((el) => el === document.activeElement);
          for (let i = 0; i < 45 && !(await active()); i++)
            await page.keyboard.press(process.env.WB_ENGINE==="webkit"?"Shift+Alt+Tab":"Shift+Tab");
          assert.ok(await active());
          await page.keyboard.press("ArrowRight");
          await btn("预览更改").click();
          await btn("确认保存").click();
          await dialog.waitFor({ state: "hidden" });
          const [task, , , other] = (await read()).data.projects[0].rootTasks;
          assert.equal(other.start, ghost ? "" : "2027-03-15");
          console.log({ ghost, full, focus, saved: task.start });
          if (task.start !== (full ? "2027-01-12" : "2027-01-05"))
            failed.push({ ghost, full, focus });
        },
      );
assert.deepEqual(failed, []);
