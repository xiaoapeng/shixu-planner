import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
import { schedule } from "../../src/domain/plan.ts";
for (const peer of ["a", "b"])
  for (const reload of [false, true])
    await studio(
      (p, data) => {
        p.from = "2027-01-04";
        const [a, b, c] = p.rootTasks;
        a.days = 0.4;
        b.days = 1.75;
        c.owner = "p2";
        c.start = p.from;
        p.studio = { order: [..."abcd"], batches: [], fixed: [] };
        data.projects.push({
          ...p,
          id: "other",
          name: "外部",
          rootTasks: [
            {
              ...a,
              id: "ext",
              owner: "p0",
              days: 0.6,
              rate: 0.6,
              start: "2027-01-29",
            },
          ],
          studio: {
            order: ["ext"],
            batches: [],
            fixed: [
              { id: "ext", from: "2027-01-29", to: "2027-01-29", rate: 0.6 },
            ],
          },
        });
      },
      async ({ row, btn, dialog, page, openStudio, save, read, rebase }) => {
        const choose = (id) => row(id).locator(".studioName").click();
        const field = dialog.getByLabel("批次起点");
        await choose("c");
        await btn("下月").click();
        for (const id of ["a", "b"]) {
          await row(id).locator(".studioPick").click();
          if (peer === id)
            await row("d")
              .locator(".studioPick")
              .click({ modifiers: ["ControlOrMeta"] });
          await btn("分给林晓").click();
        }
        await choose("b");
        await btn("单项操作").click();
        await btn("和上方任务合并，共 2 项").click();
        await choose("a");
        await field.fill("2027-01-29");
        await btn("确认落位").click();
        const expected = peer === "a" ? "2027-01-05" : "2027-02-01";
        const check = async (label, value = expected) => {
          await choose("d");
          const actual = await field.inputValue();
          console.log({ peer, reload, label, actual });
          assert.equal(actual, value);
        };
        await check("merged");
        if (reload) {
          await btn("退出沉浸排期").click();
          await btn("保留并退出").click();
          await dialog.waitFor({ state: "hidden" });
          await page.reload();
          await openStudio();
          await check("restore");
        }
        const next = (await read()).data,
          outside = next.projects[1];
        outside.rootTasks.push({
          ...outside.rootTasks[0],
          id: "feb",
          name: "额外",
          start: "2027-02-01",
          days: 0.25,
          rate: 0.25,
        });
        outside.studio.order.push("feb");
        outside.studio.fixed.push({
          id: "feb",
          from: "2027-02-01",
          to: "2027-02-01",
          rate: 0.25,
        });
        await save(next);
        await rebase();
        await check("rebase");
        await btn("撤销").click();
        await check("undo", "2027-02-01");
        await btn("重做").click();
        await check("redo");
        await btn("确认落位").click();
        await btn("预览更改").click();
        await btn("确认保存").click();
        await dialog.waitFor({ state: "hidden" });
        const { revision, data } = await read();
        assert.equal(revision, 4);
        assert.deepEqual(data.projects[1], outside);
        const p = data.projects[0];
        assert.deepEqual(p.studio.batches, [["a", "b"]]);
        assert.deepEqual(
          p.rootTasks.map((t) => t.start),
          [
            "2027-01-29",
            "2027-02-01",
            "2027-01-04",
            peer === "a" ? expected : "2027-02-03",
          ],
        );
        assert.deepEqual(
          schedule(p.rootTasks[1], data.calendar).slots.map((s) => s.load),
          [0.75, 1],
        );
      },
    );
