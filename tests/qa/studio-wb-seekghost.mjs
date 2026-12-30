import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const start = "2027-01-29",
  end = "2027-02-01";
const failures = [];
for (const seek of ["control", "bar", "outside"])
  await studio(
    (p, data) => {
      const [a, b, c] = p.rootTasks;
      Object.assign(a, { owner: "p2", days: 0.25 });
      Object.assign(b, { owner: "p2", predecessors: [{ id: "a", lag: 0 }] });
      p.studio = { order: [..."abcd"], batches: [["a", "b"]], fixed: [] };
      data.projects.push({
        ...p,
        id: "q",
        name: "跨月",
        studio: undefined,
        rootTasks: [
          { ...c, id: "extra", owner: "p2", days: 0.75, rate: 0.75, start },
        ],
      });
    },
    async ({ btn, dialog, row, read }) => {
      await row("a").locator(".studioName").click();
      const input = dialog.getByLabel("批次起点");
      await input.fill(start);
      const b = row("b").locator(".studioOutside");
      assert.match(await b.innerText(), /2\/1/);
      if (seek === "bar") await row("a").locator(".studioBar").click();
      if (seek === "outside") await b.click();
      console.log({
        seek,
        input: await input.inputValue(),
        month: await dialog.getByLabel("排期月份").inputValue(),
      });
      await btn("确认落位").click();
      await btn("预览更改").click();
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
      const dates = (await read()).data.projects[0].rootTasks
        .slice(0, 2)
        .map((t) => t.start);
      console.log({ seek, dates });
      if (dates.join() !== [start, end].join()) failures.push({ seek, dates });
    },
  );
assert.deepEqual(failures, []);
