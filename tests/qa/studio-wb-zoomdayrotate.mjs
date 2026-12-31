import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const missed = [];
const jump = !!process.env.STUDIO_DAY_JUMP;
const scroll = jump || !!process.env.STUDIO_DAY_SCROLL;
const hold = !!process.env.STUDIO_DAY_HOLD;
for (const day of ["05", "14"])
  await studio(
    (p) => {
      p.from = "2027-01-01";
      p.to = "2027-01-31";
      p.rootTasks[0].owner = "p0";
      p.studio = { order: [..."abcd"], batches: [["a"]], fixed: [] };
    },
    async ({ page, dialog, btn, row, read }) => {
      const resize = async (width, height) => {
        await page.setViewportSize({ width, height });
        await page.evaluate(
          () =>
            new Promise((r) =>
              requestAnimationFrame(() =>
                requestAnimationFrame(() => requestAnimationFrame(r)),
              ),
            ),
        );
      };
      await resize(844, 390);
      await row("a").locator(".studioName").click();
      const input = dialog.getByLabel("批次起点");
      await input.fill("2027-01-18");
      const tab = process.env.WB_ENGINE === "webkit" ? "Alt+Tab" : "Tab";
      const date = "2027-01-" + day;
      const active = () =>
        page.evaluate(() => {
          const el = document.activeElement;
          const r = el.getBoundingClientRect();
          return {
            day: el.dataset.studioDay,
            x: r.left,
            visible: el.contains(
              document.elementFromPoint(
                r.left + r.width / 2,
                r.top + r.height / 2,
              ),
            ),
          };
        });
      await dialog
        .locator(
          '[data-studio-day="2027-01-' + (day === "05" ? "04" : "13") + '"]',
        )
        .focus();
      await page.keyboard.press(tab);
      const before = await active();
      assert.equal(before.day, date);
      assert.ok(before.visible);
      if (hold) await page.keyboard.down("Space");
      if (scroll) {
        await dialog
          .locator(".studioView")
          .evaluate((el) => el.scrollTo({ left: 200 }));
        await page.evaluate(
          () =>
            new Promise((r) =>
              requestAnimationFrame(() => requestAnimationFrame(r)),
            ),
        );
        if (jump) {
          const offset = () =>
            dialog.locator(".studioView").evaluate((el) => el.scrollLeft);
          const orig = await offset();
          await resize(844, 392);
          const changed = await offset();
          console.log({ day, orig, changed });
          assert.ok(orig > 150);
          if (Math.abs(orig - changed) > 2) missed.push(day);
        }
      } else await resize(390, 844);
      const rotated = await active();
      if (hold) await page.keyboard.up("Space");
      else await page.keyboard.press("Enter");
      const after = await active();
      const value = await input.inputValue();
      await btn("确认落位").click();
      await btn("预览更改").click();
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
      const { data, revision } = await read();
      const start = data.projects[0].rootTasks[0].start;
      console.log(
        JSON.stringify({ before, rotated, after, value, revision, start }),
      );
      assert.equal(start, value);
      assert.equal(revision, 3);
      assert.ok([date, "2027-01-18"].includes(start));
      if (!(scroll ? after : rotated).visible && value !== "2027-01-18")
        missed.push(day);
    },
  );
assert.deepEqual(missed, []);
