import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
import { schedule } from "../../src/domain/plan.ts";
const fri = "2027-12-31",
  sat = "2028-01-01",
  mon = "2028-01-03",
  tue = "2028-01-04";
const results = [];
const reassign = process.env.STUDIO_IMPACT_REASSIGN === "1";
const again = process.env.STUDIO_IMPACT_UNLINK === "twice";
const guard = process.env.STUDIO_IMPACT_UNLINK === "guard";
const remove = again || guard || process.env.STUDIO_IMPACT_UNLINK === "1";
for (const path of guard
  ? ["diamond", "relink", "shared"]
  : remove
    ? ["before", "mid", "after"]
    : ["owner", "edge", "separate"])
  await studio(
    (p, data) => {
      p.from = "2027-12-27";
      p.to = "2028-02-29";
      data.calendar = { [sat]: true, [mon]: false };
      Object.assign(p.rootTasks[0], {
        owner: reassign ? "p0" : "p2",
        start: fri,
      });
      const c = p.rootTasks[2];
      c.owner = path === "owner" ? "p2" : "p0";
      if (path === "edge" || remove) c.predecessors = [{ id: "a", lag: 0 }];
      if (path === "diamond") {
        Object.assign(p.rootTasks[1], {
          owner: "p1",
          start: tue,
          predecessors: [{ id: "a", lag: 0 }],
        });
        c.predecessors.push({ id: "b", lag: 0 });
      }
      if (path === "shared") c.owner = "p2";
      data.projects.push({
        ...p,
        id: "q",
        name: "外部",
        rootTasks: [
          {
            ...p.rootTasks[1],
            id: "ext",
            owner: reassign || guard ? "p0" : c.owner,
            start: fri,
            days: 1.2,
            profile: [0.23, 0.43, 0.54],
          },
        ],
      });
      p.studio = { order: [..."abcd"], batches: [], fixed: [] };
    },
    async ({ row, dialog, btn, save, rebase, read, page, openStudio }) => {
      const choose = (id) => row(id).locator(".studioName").click();
      const change = async (days) => {
        await choose("a");
        await btn("单项操作").click();
        await btn("改工作量").click();
        await dialog
          .getByRole("spinbutton", { name: /工作量（人日）/ })
          .fill(String(days));
        await btn("应用").click();
      };
      if (reassign) {
        await row("a").locator(".studioOwner").click();
        await btn("分给周宁").click();
      }
      const unlink = async () => {
        await btn(path === "diamond" ? "依赖 3" : "依赖 1").click();
        if (path === "diamond") {
          const rows = dialog
            .locator(".studioPair")
            .filter({ hasText: "任务a" })
            .filter({ hasText: "任务c" });
          await rows.getByRole("button", { name: "解除依赖" }).click();
          return;
        }
        await btn("解除依赖").click();
      };
      if (guard || path === "before") await unlink();
      await change(2);
      if (path === "mid") await unlink();
      if (path === "relink") {
        await btn("连依赖").click();
        await choose("a");
        await choose("c");
        if (await btn("结束连线").isVisible()) await btn("结束连线").click();
      }
      await choose("c");
      await dialog.getByLabel("批次起点").fill(fri);
      await btn("确认落位").click();
      const prior = await row("c").locator(".studioBar").getAttribute("title");
      if (remove)
        assert.ok(
          prior.includes(
            path === "diamond"
              ? "2028-01-05"
              : guard || path === "after"
                ? tue
                : fri,
          ),
          prior,
        );
      if (path === "after") await unlink();
      await change(3);
      const latest = (await read()).data;
      latest.projects[0].rootTasks[0].days = 3;
      const restored = again && path === "mid";
      if (restored) delete latest.projects[0].rootTasks[2].predecessors;
      await save(latest);
      await rebase();
      const alert = await dialog
        .locator(".studioPanel.rebase [role=alert]")
        .allInnerTexts();
      console.log({ path, prior, alert });
      const current = await read();
      assert.equal(current.revision, 3);
      assert.deepEqual(current.data, latest);
      if (remove ? guard || path === "after" : path !== "separate") {
        results.push(/未完成.*工作量/.test(alert.join(" ")));
        return;
      }
      results.push(alert.length === 0);
      if (alert.length) return;
      if (again) {
        await btn("退出沉浸排期").click();
        await btn("保留并退出").click();
        await dialog.waitFor({ state: "hidden" });
        await page.reload();
        await openStudio();
        await dialog.getByText(/已恢复本标签页的试排草稿/).waitFor();
        latest.projects[0].rootTasks[0].days = 4;
        latest.projects[1].rootTasks[0].profile = [0.62, 0.27, 0.31];
        if (restored)
          latest.projects[0].rootTasks[2].predecessors = [{ id: "a", lag: 0 }];
        await save(latest);
        await rebase();
        assert.deepEqual(
          await dialog
            .locator(".studioPanel.rebase [role=alert]")
            .allInnerTexts(),
          [],
        );
        const bar = await row("c").locator(".studioBar").getAttribute("title");
        assert.ok(bar.includes(restored ? "2028-01-06" : fri), bar);
        assert.equal((await read()).revision, 4);
      }
      await btn("预览更改").click();
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
      const { data, revision } = await read();
      assert.equal(revision, again ? 5 : 4);
      assert.deepEqual(data.projects[1], latest.projects[1]);
      const [a, , c] = data.projects[0].rootTasks;
      assert.equal(a.days, again ? 4 : 3);
      assert.equal(a.owner, "p2");
      assert.equal(schedule(a, data.calendar).end, again ? "2028-01-05" : tue);
      if (restored) {
        assert.deepEqual(c.predecessors, [{ id: "a", lag: 0 }]);
        assert.equal(c.start, "2028-01-06");
        return;
      }
      if (remove) assert.equal(c.predecessors?.length ?? 0, 0);

      assert.deepEqual(
        schedule(c, data.calendar).slots.map((s) => [s.day, s.load]),
        [
          [fri, again ? 0.38 : 0.77],
          [sat, again ? 0.62 : 0.23],
        ],
      );
    },
    "2027-12-27",
  );
assert.deepEqual(results, [true, true, true]);
