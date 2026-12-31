import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const fail = [];
const release = !!process.env.STUDIO_FIXED_RELEASE;
const same = !!process.env.STUDIO_FIXED_SAME;
const seek = !!process.env.STUDIO_FIXED_SEEK;
const apply = seek || release || same || !!process.env.STUDIO_FIXED_APPLY;
for (const day of ["05", apply ? "12" : "14"])
  for (const close of [apply ? "Enter" : "Escape", "pointer"])
    await studio(
      (p) => {
        Object.assign(p.rootTasks[1], {
          owner: "p0",
          start: "2027-01-" + day,
          days: 0.1,
          rate: 0.1,
        });
        p.studio = {
          order: [..."abcd"],
          batches: [],
          fixed: [
            {
              id: "b",
              from: "2027-01-" + day,
              to: "2027-01-" + day,
              rate: 0.1,
            },
          ],
        };
      },
      async ({ page, row, btn, dialog, read }) => {
        page.setDefaultTimeout(7000);
        const resize = async (width, height) => {
          await page.setViewportSize({ width, height });
          await page.waitForTimeout(150);
        };
        const where = () =>
          page.evaluate(() => {
            let a = document.activeElement;
            const r = a.getBoundingClientRect();
            return {
              tag: a.tagName,
              id: a.className,
              keyboard: a.matches(":focus-visible"),
              x: r.x,
              y: r.y,
              left: document.querySelector(".studioView").scrollLeft,
              vis: a.contains(
                document.elementFromPoint(
                  r.x + r.width / 2,
                  r.y + r.height / 2,
                ),
              ),
            };
          });
        await resize(844, 390);
        const bar = row("b").locator(
          release && !process.env.STUDIO_RELEASE_BAR
            ? ".studioFixed"
            : ".studioBar",
        );
        await bar.focus();
        const before = await where();
        await page.keyboard.press("Enter");
        await dialog.getByLabel("固定开始日期").waitFor();
        if (!process.env.STUDIO_FIXED_KEEP) await resize(390, 844);
        const destination = (same ? "2027-01-" : "2027-02-") + day;
        if (release) {
          if (close === "Enter") await btn("退回待分配").press("Enter");
          else await btn("退回待分配").click();
        } else if (apply) {
          if (same)
            await dialog.getByLabel("每工作日投入（人日）").fill("0.23");
          await dialog.getByLabel("固定结束日期").fill(destination);
          await dialog.getByLabel("固定开始日期").fill(destination);
          if (close === "Enter") await btn("应用固定投入").press("Enter");
          else await btn("应用固定投入").click();
        } else if (close === "Escape") await page.keyboard.press("Escape");
        else await btn("关闭操作面板").click();
        await page.waitForTimeout(160);
        const after = await where();
        if (seek) {
          assert.match(after.id, /studioOutside/);
          await page.keyboard.press("Enter");
          await row("b").locator(".studioBar").waitFor();
          const returned = await where();
          console.log({ returned });
          assert.equal(returned.id, "studioName");
          assert.ok(returned.vis);
          assert.equal(
            await row("b").evaluate((b) => b.contains(document.activeElement)),
            true,
          );
        }
        await page.keyboard.press("Tab");
        const tab = await where();
        console.log(JSON.stringify({ day, close, before, after, tab }));
        if (!after.vis || after.tag === "BODY") fail.push(day + close);
        assert.equal((await read()).revision, 2);
        if (apply) {
          await btn("预览更改").click();
          await btn("确认保存").click();
          await dialog.waitFor({ state: "hidden" });
          const latest = await read(),
            p = latest.data.projects[0];
          assert.equal(latest.revision, 3);
          if (release) {
            const b = p.rootTasks[1];
            console.log(
              JSON.stringify({
                fixed: p.studio.fixed,
                owner: b.owner,
                start: b.start,
                days: b.days,
              }),
            );
            assert.equal(p.studio.fixed.length, 0);
            assert.equal(b.start, "");
            assert.equal(b.owner, "");
            assert.equal(b.days, 0.1);
            return;
          }
          assert.equal(p.studio.fixed[0].from, destination);
          assert.equal(p.studio.fixed[0].to, destination);
          assert.equal(p.studio.fixed[0].rate, same ? 0.23 : 0.1);
        }
      },
    );
assert.deepEqual(fail, []);
