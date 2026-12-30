import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
for (const transfer of [false, true])
  await studio(
    (p) => {
      const [a, b, c, d] = p.rootTasks;
      const more = (id) => ({ ...a, id, name: "任务" + id });
      const e = more("e"),
        f = more("f"),
        g = more("g"),
        h = more("h"),
        i = more("i");
      b.locked = true;
      Object.assign(d, {
        owner: "p2",
        rate: 0.2,
        days: 0.2,
        start: "2027-01-04",
      });
      e.owner = "p0";
      g.owner = h.owner = "p2";
      p.features = [
        { id: "outer", name: "平台", color: 0, tasks: [a, b, c] },
        {
          id: "inner",
          name: "子项",
          parentId: "outer",
          color: 1,
          tasks: [d, e, f, g, h],
        },
        { id: "other", name: "平台", color: 2, tasks: [i] },
      ];
      p.rootTasks = [];
      p.studio = {
        order: ["a", "b", "c", "d", "e", "f", "g", "h", "i"],
        batches: [["g", "h"]],
        fixed: [{ id: "d", from: d.start, to: d.start, rate: 0.2 }],
      };
    },
    async ({ btn, dialog, read }) => {
      const initial = await read();
      await btn("选特性").click();
      const options = dialog.locator(".studioFeature");
      console.log(await options.allInnerTexts());
      await options.nth(0).locator("input").check();
      await options.nth(1).locator("input").check();
      const selected = await dialog.locator(".studioPanelBody").innerText();
      console.log(selected);
      assert.match(selected, /4 项可选，跳过 4 项/);
      await btn(transfer ? "包含改派，共 4 项" : "选择未指派项").click();
      await btn("分给周宁").click();
      await btn("预览更改").click();
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
      const final = await read();
      const p = final.data.projects[0],
        before = initial.data.projects[0];
      const tasks = (proj) => proj.features.flatMap((f) => f.tasks);
      const chosen = transfer ? ["a", "c", "e", "f"] : ["a", "c", "f"];
      assert.deepEqual(
        tasks(p),
        tasks(before).map((t) =>
          chosen.includes(t.id) ? { ...t, owner: "p2" } : t,
        ),
      );
      assert.deepEqual(p.studio, {
        ...before.studio,
        batches: [["a"], ["c"], transfer ? ["e", "f"] : ["f"], ["g", "h"]],
      });
    },
  );
