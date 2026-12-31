import { schedule } from "../../src/domain/plan.ts";
import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const start = "2099-12-30",
  to = "2099-12-31";
for (const total of process.env.STUDIO_CENT_BOUNDARY === "1"
  ? [0.51, 0.5, 0.49]
  : [0.51])
  for (const initial of ["", "p0"])
    await studio(
      (p, data) => {
        p.from = start;
        p.to = to;
        p.rootTasks[0].owner = initial;
        p.rootTasks[0].days = total;
        data.projects.push({
          ...p,
          id: "q",
          name: "外部",
          rootTasks: [
            {
              ...p.rootTasks[3],
              id: "ext",
              owner: "p2",
              start,
              days: 0.8,
              profile: [0.55, 0.25],
            },
          ],
          overheads: [
            {
              id: "charge",
              owner: "p2",
              scope: "project",
              mode: "rate",
              rate: 0.35,
              name: "例会",
            },
          ],
        });
      },
      async ({ row, dialog, btn, read, save, rebase }) => {
        console.log(start, to, initial);

        await row("a").locator(".studioPick").click();
        const person = btn("分给周宁");
        await person
          .getByText(/可先分人|预计/)
          .first()
          .waitFor();
        const label = await person.innerText();
        console.log({ initial, total, label });
        assert.match(label, /余 0.1 人日/);
        assert.equal(label.includes("可先分人"), total > 0.5);
        assert.ok(await person.isEnabled());
        await person.click();
        await row("a").locator(".studioName").click();
        if (total > 0.5) {
          if (await btn("确认落位").isEnabled()) await btn("确认落位").click();
          assert.match(await dialog.innerText(), /无法满足任务投入要求/);
          assert.equal(
            await row("a").locator(".studioBar.emptyBar").count(),
            1,
          );
          assert.equal((await read()).revision, 2);
        } else await btn("确认落位").click();
        const remote = (await read()).data;
        remote.projects[1].rootTasks[0].profile = [0.25, 0.55];
        if (total > 0.5) {
          remote.projects[1].rootTasks[0].days = 0.79;
          remote.projects[1].rootTasks[0].profile = [0.25, 0.54];
        }
        await save(remote);
        await rebase();
        if (total > 0.5) {
          await row("a").locator(".studioName").click();
          await btn("确认落位").click();
        }
        await btn("预览更改").click();
        await btn("确认保存").click();
        await dialog.waitFor({ state: "hidden" });
        const final = await read();
        assert.equal(final.revision, 4);
        assert.deepEqual(final.data.projects[1], remote.projects[1]);
        const task = final.data.projects[0].rootTasks[0];
        assert.equal(task.start, start);
        assert.equal(task.owner, "p2");
        assert.equal(task.days, total);
        assert.deepEqual(
          schedule(task, final.data.calendar).slots.map((s) => s.load),
          [0.4, Number((total - 0.4).toFixed(2))],
        );
      },
      start,
    );
