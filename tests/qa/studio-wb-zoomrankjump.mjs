import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const n = Number(process.env.STUDIO_RANK_ROWS || 205);
const reverse = process.env.STUDIO_RANK_REVERSE === "1";
const remote = reverse || process.env.STUDIO_RANK_REBASE === "1";
const batch = Array.from({ length: n - 4 }, (_, i) => "x" + i);
for (const folded of [false, true])
  await studio(
    (p) => {
      const [a, b, c, d] = p.rootTasks;
      Object.assign(a, {
        owner: "p2",
        start: "2027-01-29",
        days: 0.7,
        rate: 0.5,
      });
      p.rootTasks = [
        a,
        b,
        ...batch.map((id) => ({
          ...b,
          id,
          name: "任务" + id,
          owner: "p0",
          days: 0.01,
        })),
        c,
        d,
      ];
      p.studio = {
        order: p.rootTasks.map((t) => t.id),
        batches: [batch],
        fixed: [],
      };
    },
    async ({ page, dialog, btn, row, order, read, save, rebase }) => {
      page.setDefaultTimeout(8000);
      await btn("全局").click();
      if (folded) await btn("折叠A批").click();
      const expect = async (target) => {
        await page.waitForTimeout(130);
        const state = await dialog.evaluate((root) => {
          const a = document.activeElement,
            r = a.getBoundingClientRect();
          const view = root.querySelector(".studioView");
          return {
            id: a.closest("[data-studio-task]")?.dataset.studioTask,
            control: a.className,
            top: view.scrollTop,
            visible: a.contains(
              document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2),
            ),
          };
        });
        console.log({ n, folded, target, state });
        assert.equal(state.id, "b");
        assert.equal(state.control, "studioRank");
        assert.ok(state.visible);
        assert.equal(
          (await order()).indexOf("b"),
          folded ? target - batch.length + 1 : target,
        );
      };
      const rank = row("b").locator(".studioRank");
      await rank.press("ArrowDown");
      await expect(n - 3);
      await page.keyboard.press("ArrowDown");
      await expect(n - 2);
      await page.keyboard.press("ArrowUp");
      await expect(n - 3);
      await page.keyboard.press("ArrowUp");
      await page.waitForTimeout(120);
      assert.equal((await order()).indexOf("b"), 1);
      await page.keyboard.press("ArrowDown");
      await expect(n - 3);
      if (remote) {
        const next = (await read()).data;
        const project = next.projects[0];
        next.calendar["2027-01-30"] = true;
        if (reverse) {
          project.studio.batches[0].reverse();
          project.studio.order.splice(
            2,
            batch.length,
            ...project.studio.batches[0],
          );
        }
        project.studio.order.splice(-2, 2, "d", "c");
        project.studio.batches.push(["d", "c"]);
        for (const t of project.rootTasks.slice(-2)) t.owner = "p2";
        await save(next);
        await rebase();
        const after = await order();
        console.log({
          folded,
          first: after.slice(0, 3),
          last: after.slice(-4),
          summary: await dialog.locator(".studioSummary").innerText(),
        });
        await btn("撤销").click();
        await btn("重做").click();
        assert.deepEqual(await order(), after);
      }
      await btn("预览更改").click();
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
      const { data, revision } = await read();
      const project = data.projects[0];
      const savedBatch = reverse ? batch.slice().reverse() : batch;
      assert.equal(revision, remote ? 4 : 3);
      assert.deepEqual(project.studio.order, [
        "a",
        ...savedBatch,
        "b",
        ...(remote ? ["d", "c"] : ["c", "d"]),
      ]);
      assert.deepEqual(
        project.studio.batches,
        remote ? [savedBatch, ["d", "c"]] : [savedBatch],
      );
      assert.equal(project.rootTasks[0].start, "2027-01-29");
    },
  );
