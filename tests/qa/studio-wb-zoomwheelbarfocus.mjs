import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const failures = [];
const scroll = process.env.STUDIO_BAR_SCROLL;
const other = process.env.STUDIO_BAR_OTHER;
const pinch = process.env.STUDIO_BAR_PINCH;
if (pinch) process.env.WB_MOBILE = "1";
const pin = process.env.STUDIO_WHEEL_PIN;
const rotate = pin && process.env.STUDIO_PIN_ROTATE;
const mod = process.env.STUDIO_WHEEL_META ? "Meta" : "Control";
for (const reverse of rotate ? [true] : pinch ? [false] : [false, true])
  await studio(
    (p) => {
      Object.assign(p.rootTasks[0], { owner: "p2", start: "2027-01-05" });
      if (scroll)
        for (let i = 0; i < 40; i++)
          p.rootTasks.push({
            ...p.rootTasks[3],
            id: "e" + i,
            name: "任务" + i,
          });
      if (other) p.rootTasks[1].owner = "p0";
      p.studio = {
        order: p.rootTasks.map((t) => t.id),
        batches: [["a"]],
        fixed: [],
      };
    },
    async ({ page, dialog, row, read, btn }) => {
      if (pinch) await page.setViewportSize({ width: 620, height: 844 });
      await row(other ? "b" : "a")
        .locator(".studioName")
        .click();
      const input = dialog.getByLabel("批次起点");
      if (other && !rotate) await input.fill("2027-01-29");
      const bar = row("a").locator(".studioBar");
      const outside = row("a").locator(".studioOutside");
      const month = dialog.getByLabel("排期月份");
      if (rotate) {
        await page.setViewportSize({ width: 1440, height: 760 });
        await btn("周").click();
        if (other) await input.fill("2027-01-29");
      } else if (reverse && !pin) await month.fill("2027-02");
      const control = pin
        ? row("a").locator(".studioPin")
        : reverse
          ? outside
          : bar;
      const next = reverse ? bar : outside;
      await row("a").locator(".studioOwner").focus();
      const tabKey = process.env.WB_ENGINE === "webkit" ? "Alt+Tab" : "Tab";
      await page.keyboard.press(tabKey);
      if (pin) await page.keyboard.press(tabKey);
      assert.ok(await control.evaluate((el) => el === document.activeElement));
      const view = dialog.locator(".studioView");
      const top = () => view.evaluate((e) => e.scrollTop);
      if (scroll) {
        const box = await row("c").locator(".studioName").boundingBox();
        await page.mouse.move(box.x + 10, box.y + 10);
        await page.mouse.wheel(0, 1100);
        await page.waitForTimeout(380);
        assert.ok((await top()) > 200);
      }
      const scrolled = await top();
      const pivot = dialog.locator(
        '[data-studio-day="' +
          (reverse
            ? pin
              ? "2027-01-05"
              : "2027-02-01"
            : pinch
              ? "2027-01-12"
              : "2027-01-27") +
          '"]',
      );
      const r = await pivot.boundingBox();
      await page.mouse.move(r.x + r.width / 2, r.y + r.height / 2);
      const state = () =>
        dialog.evaluate((root) => {
          const a = document.activeElement;
          const ruler = root.querySelector("[data-axis-ruler]");
          return {
            tag: a.tagName,
            control: a.className,
            task: a.closest("[data-studio-task]")?.dataset.studioTask,
            first: ruler.dataset.first,
            last: ruler.dataset.last,
          };
        });
      const before = await state();
      if (pinch) {
        const cdp = await page.context().newCDPSession(page);
        const touch = async (phase, distance) => {
          const touchPoints = distance
            ? [-1, 1].map((side, i) => ({
                id: i + 1,
                x: r.x + r.width / 2 + side * distance,
                y: r.y + r.height / 2,
              }))
            : [];
          await cdp.send("Input.dispatchTouchEvent", {
            type: "touch" + phase,
            touchPoints,
          });
          await page.waitForTimeout(150);
        };
        await touch("Start", 16);
        await touch("Move", 68);
        console.log({ before, during: await state() });
        await touch("End");
      } else if (rotate) {
        await page.setViewportSize({ width: 390, height: 844 });
        await page.waitForTimeout(250);
      } else
        for (
          let i = 0;
          scroll !== "skip" && i < 7 && (await control.count());
          i++
        ) {
          await page.keyboard.down(mod);
          await page.mouse.wheel(0, reverse ? 110 : -110);
          await page.keyboard.up(mod);
          await page.waitForTimeout(180);
        }
      const after = await state();
      assert.equal(await control.count(), scroll === "skip" ? 1 : 0);
      assert.equal(await next.count(), scroll === "skip" ? 0 : 1);
      if (other) {
        assert.equal(await input.inputValue(), "2027-01-29");
        assert.equal(
          await row("b").locator(".studioName").getAttribute("aria-current"),
          "true",
        );
      }
      if (scroll) {
        const prior = await top();
        const { width, height } = page.viewportSize();
        await page.setViewportSize({
          width: width + (scroll === "width" ? 2 : 0),
          height:
            height + (scroll === "grow" ? 2 : scroll === "width" ? 0 : -2),
        });
        await page.waitForTimeout(200);
        const resized = await top();
        console.log({
          reverse,
          scroll,
          scrolled,
          prior,
          resized,
          focus: after.control,
        });
        if (Math.abs(prior - resized) > 3)
          failures.push({ reverse, prior, resized });
      }
      await page.keyboard.press("Enter");
      await page.waitForTimeout(100);
      const enter = await state();
      await page.keyboard.press(tabKey);
      const tab = await state();
      console.log({ reverse, before, after, enter, tab });

      if (after.task !== "a") failures.push(reverse);
      assert.equal((await read()).revision, 2);
    },
  );
assert.deepEqual(failures, []);
