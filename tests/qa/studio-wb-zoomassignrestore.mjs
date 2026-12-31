import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
import { schedule } from "../../src/domain/plan.ts";
const results = [];
const release = process.env.STUDIO_ASSIGN_UNDO === "release";
for (const mode of ["direct", "reopen", "reload"])
  await studio(
    (p, data) => {
      p.from = "2027-01-04";
      p.rootTasks[0].owner = "p2";
      data.projects.push({
        ...p,
        id: "q",
        name: "外部",
        rootTasks: [
          {
            ...p.rootTasks[0],
            id: "ext",
            owner: "p0",
            start: "2027-02-01",
            days: 0.35,
            rate: 0.35,
          },
        ],
      });
    },
    async ({ row, btn, dialog, read, page, openStudio }) => {
      const field = dialog.getByLabel("批次起点");
      if (release) await row("c").locator(".studioRank").press("ArrowDown");
      await row("a").locator(".studioName").click();
      await btn("下月").click();
      await row("b").locator(".studioPick").click();
      const person = btn("分给林晓");
      await person.getByText(/预计/).waitFor();
      const label = await person.innerText();
      await person.click();
      const before = await field.inputValue();
      if (release) {
        await btn("上月").click();
        await row("b").locator(".studioName").click();
        await btn("单项操作").click();
        await btn("清除本项日期与人选，保留依赖").click();
      }
      if (mode !== "direct") {
        await btn("退出沉浸排期").click();
        await btn("保留并退出").click();
        await dialog.waitFor({ state: "hidden" });
        if (mode === "reload") await page.reload();
        await openStudio();
      }
      if (release) await btn("撤销").click();
      await row("c").locator(".studioName").click();
      await row("b").locator(".studioName").click();
      const after = await field.inputValue();
      await btn("确认落位").click();
      await btn("预览更改").click();
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
      const { data, revision } = await read();
      assert.equal(revision, 3);
      const b = data.projects[0].rootTasks[1];
      assert.equal(b.owner, "p0");
      const { start, end } = schedule(b, data.calendar);
      console.log(JSON.stringify({ mode, label, before, after, start, end }));
      results.push([before, after, start, end]);
    },
  );
for (const result of results)
  assert.deepEqual(result, [
    "2027-02-01",
    "2027-02-01",
    "2027-02-01",
    "2027-02-02",
  ]);
