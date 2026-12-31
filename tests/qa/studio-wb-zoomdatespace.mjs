import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const results = [];
const repeat = !!process.env.STUDIO_SPACE_ENTER;
const clear = !!process.env.STUDIO_SPACE_CLEAR;
const balance = !!process.env.STUDIO_SPACE_BALANCE;
for (const branch of [repeat ? "repeat" : "rotate", "control"])
  await studio(
    (p, data) => {
      p.from = "2027-01-04";
      p.to = "2027-01-19";
      p.rootTasks[0].owner = "p0";
      if (balance)
        data.projects.push({
          ...p,
          id: "q",
          name: "其他",
          rootTasks: [
            {
              ...p.rootTasks[0],
              id: "ext",
              start: "2027-01-06",
              days: 0.73,
              rate: 0.73,
            },
          ],
        });
      p.studio = { order: [..."abcd"], batches: [["a"]], fixed: [] };
    },
    async ({ page, dialog, row, btn, read }) => {
      const resize = async (w, h) => {
        await page.setViewportSize({ width: w, height: h });
        await page.evaluate(
          () =>
            new Promise((r) =>
              requestAnimationFrame(() =>
                requestAnimationFrame(() => requestAnimationFrame(r)),
              ),
            ),
        );
      };
      await resize(390, 844);
      const input = dialog.getByLabel("批次起点");
      await row("a").locator(".studioName").click();
      await input.fill(clear ? "" : "2027-01-18");
      await btn("全局").click();
      const zoom = dialog
        .locator(balance ? "[data-studio-balance]" : "[data-studio-zoom]")
        .first();
      const state = () =>
        page.evaluate(() => {
          const a = document.activeElement;
          return {
            node: a.tagName,
            name: a.ariaLabel,
            day: a.dataset.studioDay,
            zoom: a.dataset.studioZoom,
          };
        });
      await zoom.focus();
      const before = await state();
      const events = [];
      await page.evaluate(() => {
        window.keyTrace = [];
        window.addEventListener(
          "keydown",
          (e) => window.keyTrace.push([e.key, e.repeat, e.target.ariaLabel]),
          true,
        );
      });
      const key = repeat ? "Enter" : "Space";
      await page.keyboard.down(key);
      if (branch === "rotate") await resize(844, 390);
      const mid = await state();
      const midValue = await input.inputValue();
      if (branch === "repeat") await page.keyboard.down(key);
      await page.keyboard.up(key);
      events.push(...(await page.evaluate(() => window.keyTrace)));
      const after = await state();
      const value = await input.inputValue();
      const dirty = await btn("预览更改").isEnabled();
      const enabled = await btn("确认落位").isEnabled();
      if (enabled) {
        await btn("确认落位").click();
        await btn("预览更改").click();
        await btn("确认保存").click();
        await dialog.waitFor({ state: "hidden" });
      }
      const latest = await read(),
        saved = latest.data.projects[0].rootTasks[0].start;
      console.log(
        JSON.stringify({
          branch,
          events,
          before,
          mid,
          midValue,
          after,
          value,
          dirty,
          saved,
          revision: latest.revision,
        }),
      );
      results.push([midValue, value, saved]);
    },
  );
for (const r of results)
  assert.deepEqual(r, Array(3).fill(clear ? "" : "2027-01-18"));
