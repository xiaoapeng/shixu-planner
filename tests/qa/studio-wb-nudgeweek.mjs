import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const failures = [];
const fri = "2027-01-29",
  sat = "2027-01-30",
  mon = "2027-02-01",
  tue = "2027-02-02",
  wed = "2027-02-03";
for (const working of [true, false])
  for (const folded of [true, false])
    for (const handle of [true, false])
      await studio(
        (p, data) => {
          p.from = "2027-01-04";
          p.rootTasks[0].owner = p.rootTasks[1].owner = "p2";
          data.calendar = { [sat]: working, [tue]: false };
          data.projects.push({
            ...p,
            id: "q",
            name: "外部",
            rootTasks: [
              { ...p.rootTasks[3], id: "ext", owner: "p2", start: fri },
            ],
          });
          p.studio = { order: [..."abcd"], batches: [["a", "b"]], fixed: [] };
        },
        async ({ row, btn, dialog, read, page, openStudio }) => {
          const before = await read();
          const first = row("a");
          await first.locator(".studioName").click();
          await dialog.getByLabel("批次起点").fill(fri);
          if (folded) await btn("折叠A批").click();
          if (!working) await btn("下月").click();
          const bar = first.locator(".studioBar");
          await bar.waitFor();
          const title = await bar.getAttribute("title");
          await (handle ? first.locator(".studioHandle") : bar).press(
            "ArrowRight",
          );
          await btn("预览更改").click();
          await btn("确认保存").click();
          await dialog.waitFor({ state: "hidden" });
          await page.reload();
          await openStudio();
          await first.waitFor();
          const result = await read();
          assert.deepEqual(result.data.projects[1], before.data.projects[1]);
          const actual = result.data.projects[0].rootTasks
            .slice(0, 2)
            .map((t) => t.start);
          console.log({ working, folded, handle, title, actual });
          if (
            actual.join() !==
            (working ? [mon, wed] : [wed, "2027-02-04"]).join()
          )
            failures.push({ working, folded, handle });
        },
      );
assert.deepEqual(failures, []);
