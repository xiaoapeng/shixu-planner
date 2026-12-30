import { studio } from "./studio-wb-fixture.mjs";
import assert from "node:assert/strict";
for (const parent of [false, true])
  await studio(
    (p, data) => {
      const [a, , , d] = p.rootTasks;
      const base = { ...a };
      for (const [i, t] of p.rootTasks.entries())
        Object.assign(t, { owner: "p2", start: "2027-01-0" + [4, 5, 6, 7][i] });
      p.studio = {
        order: ["a", "b", "c", "d"],
        batches: [
          ["a", "b"],
          ["c", "d"],
        ],
        fixed: [],
      };
      let source = a.id;
      for (const [id, date] of [
        ["q", "2027-01-05"],
        ["r", "2027-01-06"],
      ]) {
        const next = {
          ...p,
          id,
          name: "外部" + id,
          studio: undefined,
          rootTasks: [],
          features: [],
        };
        const leaf = {
          ...base,
          id: "t" + id,
          name: "中继",
          owner: "p0",
          start: date,
        };
        const predecessors = [{ id: source, lag: 0 }];
        if (parent) {
          source = "f" + id;
          next.features = [
            {
              id: source,
              name: "阶段任务",
              color: 0,
              tasks: [leaf],
              predecessors,
            },
          ];
        } else {
          source = leaf.id;
          next.rootTasks = [{ ...leaf, predecessors }];
        }
        data.projects.push(next);
      }
      d.predecessors = [{ id: source, lag: 0 }];
    },
    async ({ row, btn, dialog, read, order }) => {
      const initial = await read();
      const label = async () => dialog.locator(".studioStatus").innerText();
      await row("c").locator(".studioRank").press("ArrowUp");
      console.log(parent, await label());
      assert.deepEqual(await order(), ["a", "b", "c", "d"]);
      assert.ok(await btn("预览更改").isDisabled());
      await btn("连依赖").click();
      for (const id of ["d", "a"]) await row(id).locator(".studioName").click();
      console.log(parent, await label());
      assert.ok(await btn("预览更改").isDisabled());
      assert.equal((await read()).revision, initial.revision);
      if (await btn("连依赖").isVisible()) await btn("连依赖").click();
      for (const id of ["b", "c"]) await row(id).locator(".studioName").click();
      await btn("预览更改").click();
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
      const final = await read();
      const p = final.data.projects[0];
      assert.equal(final.revision, initial.revision + 1);
      assert.deepEqual(p.studio, initial.data.projects[0].studio);
      assert.deepEqual(
        p.rootTasks[2].predecessors.map((e) => e.id),
        ["b"],
      );
      assert.deepEqual(
        final.data.projects.slice(1),
        initial.data.projects.slice(1),
      );
    },
  );
