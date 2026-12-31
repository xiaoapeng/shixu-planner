import assert from "node:assert/strict";
import { schedule } from "../../src/domain/plan.ts";
import { studio } from "./studio-wb-fixture.mjs";
for (const remote of [false, true])
  await studio(
    (p, data) => {
      const [a, b, c, d] = p.rootTasks;
      Object.assign(a, { owner: "p2", days: 0.85 });
      for (const t of [b, c]) t.owner = "p0";
      Object.assign(d, {
        owner: "p2",
        start: "2027-01-29",
        days: 0.4,
        rate: 0.2,
      });
      p.studio = {
        order: [..."abcd"],
        batches: [["a"], ["b", "c"]],
        fixed: [{ id: "d", from: "2027-01-29", to: "2027-02-01", rate: 0.2 }],
      };
      data.projects.push({
        ...p,
        id: "q",
        name: "其他",
        rootTasks: [
          {
            ...a,
            id: "x",
            start: "2027-01-29",
            days: 0.78,
            profile: [0.51, 0.27],
          },
        ],
        studio: { order: ["x"], batches: [["x"]], fixed: [] },
      });
    },
    async ({ row, dialog, btn, read, save, rebase, page, openStudio }) => {
      const before = await read();
      const a = row("a");
      const field = dialog.getByLabel("批次起点", { exact: true });
      const shape = async () => {
        assert.equal(await a.locator(".studioGroup").count(), 0);
        await a.locator(".studioName").click();
        await btn("单项操作").waitFor();
        await btn("折叠A批").waitFor();
      };
      await shape();
      assert.ok(await btn("预览更改").isDisabled());
      assert.equal(before.revision, 2);
      assert.deepEqual(before.data.projects[0].studio.batches, [
        ["a"],
        ["b", "c"],
      ]);
      await field.fill("2027-01-29");
      await btn("全局").click();
      await btn("确认落位").click();
      let other = before.data.projects[1];
      if (remote) {
        const next = (await read()).data;
        other = next.projects[1];
        other.rootTasks[0].profile = [0.43, 0.35];
        await save(next);
        await rebase();
      }
      await btn("撤销").click();
      await shape();
      await btn("重做").click();
      await btn("预览更改").click();
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
      await page.reload();
      await openStudio();
      await shape();
      const { data, revision } = await read();
      const p = data.projects[0];
      const slots = schedule(p.rootTasks[0], data.calendar).slots.map((s) => [
        s.day,
        s.load,
      ]);
      console.log(
        JSON.stringify({
          remote,
          revision,
          slots,
          batches: p.studio.batches,
          external: data.projects[1].studio.batches,
        }),
      );
      assert.equal(revision, remote ? 4 : 3);
      assert.deepEqual(p.studio.batches, [["b", "c"]]);
      assert.deepEqual(p.studio.fixed, before.data.projects[0].studio.fixed);
      assert.deepEqual(data.projects[1], other);
      assert.deepEqual(slots, [
        ["2027-01-29", remote ? 0.37 : 0.29],
        ["2027-02-01", remote ? 0.45 : 0.53],
        ["2027-02-02", 0.03],
      ]);
    },
  );
