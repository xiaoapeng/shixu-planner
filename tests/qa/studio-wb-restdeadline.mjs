import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const results = [];
for (const end of ["2027-01-08", "2027-01-10", "2027-01-31"])
  await studio(
    (p) => {
      p.to = end;
      p.phases = [{ id: "stage", name: "开发", color: 0, date: p.from }];
      Object.assign(p.rootTasks[0], {
        owner: "p2",
        start: "2027-01-04",
        phaseDeadline: { id: "stage", advance: 0 },
      });
    },
    async ({ row, dialog }) => {
      const markers = row("a").locator(".studioDeadline");
      const before = await markers.evaluateAll((es) => es.map((e) => e.title));
      const title = await row("a").locator(".studioName").getAttribute("title");
      await dialog.getByLabel("休息日").check();
      const after = await markers.evaluateAll((es) => es.map((e) => e.title));
      console.log({ end, before, title, after });
      assert.deepEqual(after, ["阶段截止 " + end]);
      results.push({ before, after });
    },
  );
for (const { before, after } of results) assert.deepEqual(before, after);
