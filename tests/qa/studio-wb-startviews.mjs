import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const fails = [];
for (const dated of [false, true])
  await studio(
    (p) => {
      const [a, b] = p.rootTasks;
      a.owner = b.owner = "p2";
      b.predecessors = [{ id: "a", lag: 0 }];
      if (dated) {
        a.start = "2027-01-11";
        b.start = "2027-01-12";
      }
      p.studio = { order: [..."abcd"], batches: [["a", "b"]], fixed: [] };
    },
    async ({ btn, dialog, row, read }) => {
      const original = await read();
      const date = dialog.getByLabel("批次起点");
      await row("a").locator(".studioName").click();
      for (const typed of ["2027-01-21", ""])
        for (const action of [
          "休息日",
          "只看相关连线",
          "折叠A批",
          "依赖 1",
          "管理批次",
          "同项",
          "同批",
        ]) {
          await date.fill(typed);
          if (action === "同项" || action === "同批")
            await row(action === "同项" ? "a" : "b")
              .locator(".studioName")
              .click();
          else if (action === "折叠A批") {
            await btn(action).click();
            await btn("展开A批").click();
          } else if (action === "休息日" || action === "只看相关连线")
            await dialog.getByLabel(action, { exact: true }).click();
          else {
            await btn(action).click();
            await btn("关闭操作面板").click();
          }
          if (!(await date.isVisible()))
            console.log({
              dated,
              typed,
              action,
              open: await dialog.isVisible(),
              tail: (await dialog.isVisible())
                ? (await dialog.innerText()).slice(-130)
                : "",
            });
          const actual = await date.inputValue();
          const enabled = await btn(
            dated ? "整体平移" : "确认落位",
          ).isEnabled();
          if (actual !== typed || enabled !== !!typed)
            fails.push({ dated, typed, action, actual, enabled });
        }
      assert.equal((await read()).revision, original.revision);
    },
  );
console.table(fails);
assert.equal(fails.length, 0);
