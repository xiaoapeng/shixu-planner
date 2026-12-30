import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const failed = [];
for (const original of [0, 0.35])
  for (const amount of [0.35, 0])
    for (const placed of [true, false])
      await studio(
        (p, data) => {
          p.from = "2027-01-04";
          p.rootTasks[0].owner = p.rootTasks[1].owner = "p2";
          p.studio = { order: [..."abcd"], fixed: [], batches: [["a", "b"]] };
          data.projects.push({
            ...p,
            id: "q",
            name: "外部",
            studio: undefined,
            rootTasks: [{ ...p.rootTasks[2], id: "ext" }],
          });
          if (original) {
            for (const task of p.rootTasks.slice(0, 2)) task.profile = [0.65];
            Object.assign(data.projects[1].rootTasks[0], {
              owner: "p2",
              start: p.from,
              days: original,
              rate: original,
            });
          }
        },
        async ({ page, btn, dialog, row, read, save, rebase, openStudio }) => {
          await row("a").locator(".studioName").click();
          if (placed) await btn("确认落位").click();
          await btn("管理批次").click();
          await btn("清除整批日期与人选，保留依赖").click();
          await row("a").locator(".studioPick").click();
          await btn("分给周宁").click();
          await btn("预览更改").click();
          const before = await dialog.locator(".studioPanelBody").innerText();
          assert.ok(!before.includes("每日投入已调整"));
          await page.keyboard.press("Escape");
          const data = (await read()).data;
          data.projects[1].name += "改名";
          if (amount)
            Object.assign(data.projects[1].rootTasks[0], {
              owner: "p2",
              start: "2027-01-04",
              days: amount,
              rate: amount,
            });
          else data.projects[1].rootTasks[0].start = "";
          await save(data);
          await rebase();
          if (!(await btn("预览更改").isEnabled())) {
            console.log({
              placed,
              amount,
              warning: (await dialog.innerText()).slice(-180),
            });
            assert.equal((await read()).revision, 3);
            assert.ok(placed && amount !== original);
            assert.match(await dialog.innerText(), /重算|曲线/);
            return;
          }
          await btn("预览更改").click();
          const text = await dialog.locator(".studioPanelBody").innerText();
          await btn("确认保存").click();
          await dialog.waitFor({ state: "hidden" });
          await page.reload();
          await openStudio();
          await row("a").waitFor();
          const latest = await read();
          const [a, b] = latest.data.projects[0].rootTasks;
          console.log(
            JSON.stringify({
              original,
              amount,
              placed,
              a: a.profile,
              b: b.profile,
              text: text.includes("每日投入已调整"),
            }),
          );
          assert.equal(latest.revision, 4);
          assert.deepEqual(latest.data.projects[1], data.projects[1]);
          assert.equal(a.start, "");
          assert.equal(b.start, "");
          if (
            [a, b].some(
              (t) =>
                JSON.stringify(t.profile) !==
                JSON.stringify(original ? [0.65] : undefined),
            )
          )
            failed.push({ original, amount, placed, a, b });
        },
      );
assert.deepEqual(failed, []);
