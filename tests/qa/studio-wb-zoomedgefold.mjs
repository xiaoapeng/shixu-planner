import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
process.env.WB_MOBILE = "1";
const remote = process.env.STUDIO_EDGE_REMOTE;
const point = process.env.STUDIO_EDGE_PICK || "tip";
for (const remove of ["a", "b"])
  await studio(
    (p) => {
      const [a, b, c, d] = p.rootTasks;
      for (const t of [a, b])
        Object.assign(t, { owner: "p2", start: "2027-01-29", days: 0.5 });
      p.to = "2027-01-31";
      a.actual = "2027-01-30";
      b.actual = p.to;
      Object.assign(c, {
        actual: p.to,
        owner: "p0",
        start: "2027-01-29",
        predecessors: [
          { id: "a", lag: 0, type: "FF" },
          { id: "b", lag: 0, type: "FF" },
        ],
      });
      Object.assign(d, {
        owner: "p2",
        start: "2027-01-28",
        actual: p.to,
        predecessors: [{ id: "c", lag: 0, type: "FF" }],
      });
      p.studio = {
        order: [..."abcd"],
        batches: [["a", "b"], ["c"]],
        fixed: [],
      };
    },
    async ({ page, btn, dialog, read, openStudio, save, rebase }) => {
      await btn("折叠A批").tap();
      await btn("全局").tap();
      const hit = dialog
        .locator("[data-studio-edge] .hit")
        .filter({ hasText: "任务a" });
      const pt = await hit.evaluate((el, point) => {
        if (point !== "middle") {
          const e = el.parentNode
            .querySelector(point === "tip" ? "path[transform]" : "circle")
            .getBoundingClientRect();
          return {
            x: Math.round(e.x + e.width / 2),
            y: Math.round(e.y + e.height / 2),
          };
        }
        const p = el
          .getPointAtLength(el.getTotalLength() / 2)
          .matrixTransform(el.getScreenCTM());
        return { x: p.x, y: p.y };
      }, point);
      console.log({ remove, point, pt });
      await page.touchscreen.tap(pt.x, pt.y);
      const pairs = dialog.locator(".studioPair");
      await pairs.first().waitFor();
      assert.equal(await pairs.count(), 2);
      await pairs
        .filter({ hasText: "任务" + remove })
        .getByRole("button", { name: "解除依赖" })
        .tap();
      await btn("依赖 2").waitFor({ timeout: 2500 });
      await btn("撤销").tap();
      await btn("依赖 3").waitFor();
      await btn("重做").tap();
      await btn("依赖 2").waitFor({ timeout: 2500 });
      if (remote) {
        const d = (await read()).data;
        const edge = d.projects[0].rootTasks[2].predecessors.find(
          (e) => (e.id === remove) === (remote === "same"),
        );
        edge.lag = 2;
        d.calendar["2027-01-30"] = true;
        await save(d);
        await rebase();
        if (remote === "same") {
          const warning = await dialog.innerText();
          console.log(warning.slice(-240));
          assert.match(warning, /第 1 步未完成/);
          const latest = await read();
          assert.equal(latest.revision, 3);
          assert.deepEqual(
            latest.data.projects[0].rootTasks[2].predecessors,
            d.projects[0].rootTasks[2].predecessors,
          );
          return;
        }
      }
      await btn("预览更改").tap();
      await btn("确认保存").tap();
      await dialog.waitFor({ state: "hidden" });
      await page.reload();
      await openStudio();
      await btn("全局").tap();
      const saved = (await read()).data.projects[0];
      const list = saved.rootTasks.map(
        (t) => t.predecessors?.map((e) => e.id) ?? [],
      );
      console.log({ remove, list });
      assert.deepEqual(list, [[], [], [remove === "a" ? "b" : "a"], ["c"]]);
      assert.equal(await dialog.locator("[data-studio-edge]").count(), 2);
      assert.deepEqual(
        saved.rootTasks.map((t) => t.actual),
        ["2027-01-30", "2027-01-31", "2027-01-31", "2027-01-31"],
      );
      assert.equal((await read()).revision, remote ? 4 : 3);
      assert.equal(saved.rootTasks[2].predecessors[0].lag, remote ? 2 : 0);
      assert.equal(saved.rootTasks[2].predecessors[0].type, "FF");
    },
    "2027-02-03",
  );
