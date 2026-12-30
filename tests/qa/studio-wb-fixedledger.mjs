import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
import { splitNode } from "../../src/domain/tree.ts";
import { makeLeaf } from "../../src/domain/treeActions.ts";
import { schedule } from "../../src/domain/plan.ts";
const day = "2027-01-29",
  sat = "2027-01-30",
  mon = "2027-02-01";
for (const recorded of [false, true])
  for (const edit of ["none", "split", "merge", "both"])
    await studio(
      (p, data) => {
        p.from = day;
        Object.assign(p.rootTasks[0], { owner: "p2", days: 1.21 });
        data.projects.push({
          ...p,
          id: "q",
          name: "外部",
          rootTasks: [
            {
              ...p.rootTasks[1],
              id: "ext",
              owner: "p2",
              start: day,
              rate: 0.4,
              days: 0.8,
            },
          ],
          studio: {
            order: ["ext"],
            batches: [],
            fixed: [{ id: "ext", from: day, to: mon, rate: 0.4 }],
          },
        });
      },
      async ({
        api,
        group,
        read,
        save,
        page,
        dialog,
        btn,
        openStudio,
        row,
        rebase,
      }) => {
        await row("a").locator(".studioName").click();
        await btn("确认落位").click();
        if (recorded)
          await api("logEffort", {
            group,
            revision: (await read()).revision,
            task: "ext",
            days: 0.39,
            day,
            stage: "development",
          });
        for (const action of ["split", "merge"]) {
          const prev = await read(),
            data = structuredClone(prev.data),
            q = data.projects[1];
          const id = action === "split" ? "child" : "ext";
          if (action === "split") splitNode(q, "ext", "child");
          else makeLeaf(q, "ext", 1);
          if (edit === action || edit === "both")
            data.calendar[sat] = !data.calendar[sat];
          try {
            await save(data);
          } catch (error) {
            console.log({ edit, action, message: error.message });
            assert.deepEqual((await read()).data, prev.data);
            assert.ok(recorded && (edit === action || edit === "both"));
            assert.match(error.message, /已有实际记录.*唯一继承项/);
            const still = await read();
            assert.equal(still.revision, prev.revision);
            assert.deepEqual(still.work, prev.work);
            const savedCalendar = data.calendar;
            data.calendar = prev.data.calendar;
            await save(data);
            const follow = (await read()).data;
            follow.calendar = savedCalendar;
            await save(follow);
          }
          const next = await read(),
            remote = next.data.projects[1];
          console.log({
            edit,
            action,
            ledger: (next.work.ledger ?? []).map((x) => x.task),
            fixed: remote.studio.fixed,
          });
          assert.equal(remote.studio.fixed[0].id, id);
          assert.deepEqual(
            (next.work.ledger ?? []).map((x) => [x.task, x.days]),
            recorded ? [[id, 0.39]] : [],
          );
          await rebase();
        }
        const before = await read();
        await btn("预览更改").click();
        await btn("确认保存").click();
        await dialog.waitFor({ state: "hidden" });
        await page.reload();
        await openStudio();
        await row("a").waitFor();
        const after = await read();
        assert.equal(
          after.data.projects[1].rootTasks[0].days,
          after.data.calendar[sat] ? 1.2 : 0.8,
        );
        assert.deepEqual(after.work.ledger, before.work.ledger);
        assert.deepEqual(after.data.projects[1], before.data.projects[1]);
        const slots = schedule(
          after.data.projects[0].rootTasks[0],
          after.data.calendar,
        ).slots;
        assert.deepEqual(slots, [
          { day, load: 0.6 },
          { day: after.data.calendar[sat] ? sat : mon, load: 0.6 },
          { day: after.data.calendar[sat] ? mon : "2027-02-02", load: 0.01 },
        ]);
      },
      day,
    );
