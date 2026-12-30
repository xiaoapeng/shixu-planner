import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const failures = [],
  day = "2027-01-29";
for (const batch of [false, true])
  for (const change of [false, true])
    for (const value of [day, ""])
      await studio(
        (p, data) => {
          p.from = "2027-01-04";
          p.rootTasks[0].owner = "p2";
          p.studio = {
            order: [..."abcd"],
            fixed: [],
            batches: batch ? [["a"]] : [],
          };
          data.projects.push({
            ...p,
            id: "q",
            name: "外部",
            studio: undefined,
            rootTasks: [{ ...p.rootTasks[0], id: "ext", start: "2027-01-28" }],
          });
        },
        async ({ btn, dialog, row, save, read, rebase, page, openStudio }) => {
          const focus = () => row("a").locator(".studioName").click(),
            field = dialog.getByLabel("批次起点");
          await row("c").locator(".studioRank").press("ArrowDown");
          await focus();
          await field.fill(value);
          await btn(batch ? "管理批次" : "单项操作").click();
          await btn(
            "清除" + (batch ? "整批" : "本项") + "日期与人选，保留依赖",
          ).click();
          const data = (await read()).data;
          data.projects[1].rootTasks[0].start = day;
          if (change) data.projects[0].studio.batches = batch ? [] : [["a"]];
          await save(data);
          await rebase();
          if (!(await btn("预览更改").isEnabled())) {
            console.log({
              batch,
              change,
              value,
              blocked: (await dialog.innerText())
                .split("\n")
                .filter((t) => t.includes("未完成")),
            });
            assert.ok(change);
            assert.equal((await read()).revision, 3);
            await btn("关闭操作面板").click();
            await btn("撤销").click();
            await rebase();
          } else {
            assert.ok(!change);
            await btn("撤销").click();
          }
          await focus();
          const restored = await field.inputValue();
          console.log({ batch, change, value, restored });
          if (restored !== value)
            failures.push({ batch, change, value, restored });
          if (!restored) await field.fill(day);
          await btn("确认落位").click();
          await btn("预览更改").click();
          await btn("确认保存").click();
          await dialog.waitFor({ state: "hidden" });
          await page.reload();
          await openStudio();
          await row("a").waitFor();
          const latest = await read();
          assert.deepEqual(latest.data.projects[1], data.projects[1]);
          if (restored === value)
            assert.equal(
              latest.data.projects[0].rootTasks[0].start,
              "2027-02-01",
            );
        },
      );
assert.deepEqual(failures, []);
