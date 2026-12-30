import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
import { moveStudio } from "../../src/domain/studioCapacity.ts";
const failures = [];
for (const extra of [
  {},
  { order: 1 },
  { kind: "L3" },
  { locked: false },
  { skills: [] },
])
  await studio(
    (p, data) => {
      const a = p.rootTasks[0];
      Object.assign(a, { owner: "p2", start: "2027-01-08", ...extra });
      p.studio = { order: ["a", "b", "c", "d"], batches: [["a"]], fixed: [] };
      data.people[2].windows = [
        { from: "2027-01-04", to: "2027-01-04", rate: 0.35 },
      ];
      Object.assign(
        p,
        moveStudio(data, p.id, ["a"], "2027-01-04", "2026-12-30", true)
          .projects[0],
      );
    },
    async ({ row, btn, dialog, read }) => {
      const initial = await read();
      const a = initial.data.projects[0].rootTasks[0];
      console.log(a);
      assert.ok(a.profile?.length);
      for (const d of ["2027-01-08", "2027-01-04"]) {
        await row("a").locator(".studioName").click();
        await dialog.getByLabel("批次起点").fill(d);
        await btn("按余量重排").click();
      }
      if (await btn("预览更改").isEnabled()) {
        await btn("预览更改").click();
        console.log(await dialog.locator(".studioPanelBody").innerText());
        await btn("确认保存").click();
        await dialog.waitFor({ state: "hidden" });
      }
      const final = await read();
      assert.deepEqual(final.data, initial.data);
      if (final.revision !== initial.revision) failures.push(extra);
    },
  );

assert.deepEqual(failures, []);
