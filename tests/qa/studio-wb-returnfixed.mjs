import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const failed = [];
const resize = process.env.STUDIO_RESIZE === "1";
const fri = "2027-01-29",
  sat = "2027-01-30",
  mon = "2027-02-01";
for (const next of ["live", "newfixed", "none", "assign", "move"])
  for (const mode of ["plus", "minus", "same"])
    await studio(
      (p, data) => {
        p.from = fri;
        Object.assign(p.rootTasks[0], {
          owner: "p2",
          rate: 0.2,
          days: resize ? 0.7 : 0.4,
        });
        p.studio = { order: [..."abcd"], fixed: [], batches: [] };
        data.projects.push({
          ...p,
          id: "q",
          name: "外部",
          studio: undefined,
          rootTasks: [
            {
              ...p.rootTasks[1],
              id: "ext",
              owner: "p2",
              start: fri,
              days: 0.45,
              rate: 0.45,
            },
          ],
        });
      },
      async ({ page, btn, dialog, row, read, save, rebase, openStudio }) => {
        await row("a").locator(".studioName").click();
        await row("a").locator(".studioOwner").click();
        await btn("设为固定投入").click();
        await dialog.getByLabel("固定开始日期").fill(fri);
        await dialog.getByLabel("固定结束日期").fill(mon);
        await dialog.getByLabel("每工作日投入（人日）").fill("0.2");
        await btn("应用固定投入").click();
        if (next !== "live") {
          await row("a").locator(".studioFixed").click();
          await btn("退回待分配").click();
          if (next === "newfixed") {
            await row("a").locator(".studioOwner").click();
            await btn("设为固定投入").click();
            await dialog.getByLabel("固定投入负责人").selectOption("p0");
            await dialog.getByLabel("固定开始日期").fill("2027-02-08");
            await dialog.getByLabel("固定结束日期").fill("2027-02-09");
            await dialog.getByLabel("每工作日投入（人日）").fill("0.2");
            await btn("应用固定投入").click();
          } else if (next !== "none") {
            await row("a").locator(".studioPick").click();
            await btn("分给林晓").click();
            if (next === "move") {
              await dialog.getByLabel("批次起点").fill("2027-02-08");
              await btn("确认落位").click();
            }
          }
        }
        await btn("预览更改").click();
        const preview = await dialog.locator(".studioPanelBody").innerText();
        assert.ok(preview.includes("0.4 人日"));
        await page.keyboard.press("Escape");
        const data = (await read()).data;
        if (mode === "plus") data.calendar[sat] = true;
        else if (mode === "minus") data.calendar[mon] = false;
        else data.projects[1].name += "改名";
        await save(data);
        let restored = false;
        await rebase();
        if (!(await btn("预览更改").isEnabled())) {
          console.log({
            next,
            mode,
            warning: (await dialog.innerText()).slice(-140),
          });
          assert.notEqual(next, "live");
          assert.notEqual(mode, "same");
          assert.equal((await read()).revision, 3);
          assert.match(await dialog.innerText(), /第 2 步未完成/);
          await page.keyboard.press("Escape");
          const count = { none: 1, assign: 2, move: 3 }[next];
          assert.ok(count);
          for (let i = 0; i < count; i++) await btn("撤销").click();
          await rebase();
          restored = true;
        }
        await btn("预览更改").click();
        const text = await dialog.locator(".studioPanelBody").innerText();
        await btn("确认保存").click();
        await dialog.waitFor({ state: "hidden" });
        await page.reload();
        await openStudio();
        await row("a").waitFor();
        const latest = await read(),
          p = latest.data.projects[0],
          a = p.rootTasks[0];
        console.log(
          JSON.stringify({
            next,
            mode,
            start: a.start,
            days: a.days,
            preview: text.includes("0.4 人日"),
          }),
        );
        assert.deepEqual(latest.data.projects[1], data.projects[1]);
        if (restored || next === "live") {
          assert.equal(p.studio.fixed[0].to, mon);
          assert.equal(
            a.days,
            mode === "plus" ? 0.6 : mode === "minus" ? 0.2 : 0.4,
          );
          return;
        }
        assert.equal(p.studio.fixed.length, next === "newfixed" ? 1 : 0);
        assert.equal(
          a.start,
          next === "newfixed" || next === "move" ? "2027-02-08" : "",
        );
        assert.equal(a.owner, next === "none" ? "" : "p0");
        if (a.days !== 0.4) failed.push([next, mode]);
      },
    );
assert.deepEqual(failed, []);
