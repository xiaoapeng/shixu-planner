import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const rows = Number(process.env.STUDIO_PRESS_ROWS || 256);
const handle = !!process.env.STUDIO_PRESS_HANDLE;
const ids = [..."abcd", ...Array.from({ length: rows - 4 }, (_, i) => "t" + i)];
const results = [];
for (const held of [true, false])
  await studio(
    (p) => {
      p.rootTasks = ids.map((id) => ({
        ...p.rootTasks[0],
        id,
        name: "任务" + id,
      }));
      if (handle)
        Object.assign(p.rootTasks[3], { owner: "p0", start: "2027-01-05" });
      p.studio = { order: ids, batches: handle ? [["d"]] : [], fixed: [] };
    },
    async ({ page, row, btn, order, dialog, read }) => {
      const view = dialog.locator(".studioView");
      const pos = async (id, selector = ".studioRank") => {
        const r = await row(id).locator(selector).boundingBox();
        return [r.x + r.width / 2, r.y + r.height / 2];
      };
      const settle = () =>
        page.evaluate(
          () =>
            new Promise((r) =>
              requestAnimationFrame(() => requestAnimationFrame(r)),
            ),
        );
      await row("a").locator(".studioName").focus();
      await page.mouse.move(
        ...(await pos("d", handle ? ".studioHandle" : ".studioRank")),
      );
      await page.mouse.down();
      let tabs = 0;
      if (!process.env.STUDIO_PRESS_NO_TAB) {
        while (
          !(await row("a").evaluate((el) =>
            el.contains(document.activeElement),
          )) &&
          tabs++ < 30
        )
          await page.keyboard.press("Shift+Tab");
        assert.ok(tabs < 30);
      }
      if (!held) await page.mouse.up();
      await page.mouse.wheel(0, 5800);
      await page.waitForFunction(
        () => document.querySelector(".studioView").scrollTop > 0,
      );
      await settle();
      const top = await view.evaluate((el) => el.scrollTop);
      const removed = (await row("d").locator(".studioRank").count()) === 0;
      if (held) await page.mouse.up();
      await page.mouse.wheel(0, -5800);
      await page.waitForFunction(
        () => document.querySelector(".studioView").scrollTop === 0,
      );
      await settle();
      await page.mouse.move(...(await pos("a")));
      await page.mouse.down();
      await page.mouse.move(...(await pos("d")), { steps: 4 });
      await page.mouse.up();
      await settle();
      const after = (await order()).slice(0, 4).join("");
      const preview = await btn("预览更改").isEnabled();
      if (preview) {
        await btn("预览更改").click();
        await btn("确认保存").click();
        await dialog.waitFor({ state: "hidden" });
      }
      const latest = await read();
      const saved = latest.data.projects[0].studio.order.slice(0, 4).join("");
      console.log(
        JSON.stringify({
          rows,
          handle,
          held,
          tabs,
          top,
          removed,
          after,
          preview,
          saved,
        }),
      );
      results.push(saved);
    },
  );
assert.deepEqual(results, ["bcda", "bcda"]);
