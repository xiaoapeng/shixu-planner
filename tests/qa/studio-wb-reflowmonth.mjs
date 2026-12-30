import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const failed = [];
for (const gap of [false, true])
  for (const later of [false, true]) {
    const results = [];
    const short = "2027-01-05",
      long = "2027-01-29",
      next = later ? long : short;
    for (const remote of [false, true])
      await studio(
        (p, data) => {
          p.from = "2027-01-04";
          p.rootTasks[0].predecessors = [{ id: "ext", lag: 0 }];
          if (gap)
            Object.assign(p.rootTasks[1], { owner: "p0", start: p.from });
          data.projects.push({
            ...p,
            id: "q",
            name: "外部",
            rootTasks: [
              {
                ...p.rootTasks[3],
                id: "ext",
                owner: "p2",
                start: remote ? (later ? short : long) : next,
              },
            ],
          });
        },
        async ({ row, btn, dialog, read, save, rebase }) => {
          await row("a").locator(".studioPick").click();
          await row("c")
            .locator(".studioPick")
            .click({ modifiers: ["Meta"] });
          const person = btn("分给周宁");
          await person.getByText(/预计/).waitFor();
          const forecast = await person.innerText();
          await person.click();
          await row("a").locator(".studioName").click();
          await btn("确认落位").click();
          if (remote) {
            const data = (await read()).data;
            data.projects[1].rootTasks[0].start = next;
            await save(data);
            await rebase();
          }
          await row("c").locator(".studioName").click();
          const start = await dialog.getByLabel("批次起点").inputValue(),
            month = await dialog.getByLabel("排期月份").inputValue();
          await btn("确认落位").click();
          await btn("预览更改").click();
          await btn("确认保存").click();
          await dialog.waitFor({ state: "hidden" });
          const [p, q] = (await read()).data.projects;
          assert.equal(q.rootTasks[0].start, next);
          const dates = [p.rootTasks[0].start, p.rootTasks[2].start];
          console.log({ gap, later, remote, forecast, start, month, dates });
          results.push(dates.join());
        },
      );
    if (results[0] !== results[1]) failed.push({ gap, later, results });
  }
assert.deepEqual(failed, []);
