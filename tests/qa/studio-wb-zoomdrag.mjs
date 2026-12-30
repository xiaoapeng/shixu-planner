import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const failed = [];
const day = (i) => "2027-01-" + String(i).padStart(2, "0");
for (const kind of ["handle", "bar"])
  for (const target of [8, 12])
    await studio(
      (p) => {
        p.from = day(4);
        p.to = day(8);
        p.rootTasks[0].owner = "p2";
        p.studio = { order: [..."abcd"], batches: [["a"]], fixed: [] };
      },
      async ({ page, row, dialog, btn, read, openStudio }) => {
        if(process.env.WB_MOBILE==="1")await page.setViewportSize({width:620,height:844});
        await row("a").locator(".studioName").click();
        await dialog.getByLabel("批次起点").fill(day(14));
        await btn("全局").click();
        const frame = async () => {
          await page.evaluate(
            () =>
              new Promise((r) =>
                requestAnimationFrame(() => requestAnimationFrame(r)),
              ),
          );
          return dialog.locator("[data-studio-day]").evaluateAll((es) =>
            es.map((e) => {
              const r = e.getBoundingClientRect();
              return {
                day: e.dataset.studioDay,
                x: r.x + r.width / 2,
                w: r.width,
              };
            }),
          );
        };
        const before = await frame();
        const src = await row("a")
          .locator(kind === "bar" ? ".studioBar" : ".studioHandle")
          .boundingBox();
        const x = before.find((b) => b.day === day(target))?.x,
          y = src.y + src.height / 2;
        assert.ok(x, JSON.stringify(before));
        await page.mouse.move(src.x + src.width / 2, y);
        await page.mouse.down();
        await page.mouse.move(x, y, { steps: 8 });
        const mid = await frame(),
          under = mid.find((b) => Math.abs(x - b.x) < b.w / 2)?.day;
        await page.mouse.up();
        await frame();
        const tag = await row("a")
          .locator(".studioBar")
          .first()
          .getAttribute("title", { timeout: 1200 })
          .catch(() => null);
        const changed = await btn("预览更改").isEnabled();
        console.log({
          kind,
          target,
          under,
          before: before.length,
          during: mid.length,
          tag,
          changed,
        });
        if (under !== day(target) || !changed)
          failed.push([kind, target, under, changed]);
        assert.equal((await read()).revision, 2);
        if (changed) {
          await btn("预览更改").click();
          await btn("确认保存").click();
          await dialog.waitFor({ state: "hidden" });
          await page.reload();
          await openStudio();
          await row("a").waitFor();
          const saved = (await read()).data.projects[0].rootTasks[0].start;
          console.log({ saved });
          assert.equal(saved, day(target));
        }
      },
    );
assert.deepEqual(failed, []);
