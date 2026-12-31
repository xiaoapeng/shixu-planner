import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const touch = process.env.WB_MOBILE === "1";
const beforeMove = !process.env.STUDIO_PAN_ACTIVE;
const exit = !!process.env.STUDIO_PAN_EXIT;
const restore = !!process.env.STUDIO_PAN_RESTORE;
await studio(
  (p, data) => {
    p.from = "2027-01-04";
    p.to = "2027-02-16";
    p.rootTasks[0].owner = "p0";
    p.studio = { order: [..."abcd"], batches: [["a"]], fixed: [] };
    data.projects.push({
      ...p,
      studio: undefined,
      name: "其他",
      id: "q",
      rootTasks: [{ ...p.rootTasks[2], id: "ext" }],
    });
  },
  async ({ page, dialog, btn, row, save, read, openStudio }) => {
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const refresh = () =>
      page.evaluate(() => window.dispatchEvent(new Event("focus")));
    const settle = () =>
      page.evaluate(
        () =>
          new Promise((r) =>
            requestAnimationFrame(() => requestAnimationFrame(() => r())),
          ),
      );
    const axis = dialog.locator("[data-axis-ruler]");
    const bounds = () =>
      axis.evaluate((el) => [el.dataset.first, el.dataset.last]);
    if (!exit) await row("c").locator(".studioRank").press("ArrowDown");
    const orig = (await read()).data,
      reduced = structuredClone(orig);
    reduced.projects.shift();
    const rect = await dialog
      .locator('[data-studio-day="2027-01-04"]')
      .boundingBox();
    const start = {
      x: rect.x + rect.width / 2,
      y: rect.y + rect.height / 2,
      id: 1,
    };
    const dev = touch ? await page.context().newCDPSession(page) : null;
    const send = (type, dx = 0) =>
      dev.send("Input.dispatchTouchEvent", {
        type,
        touchPoints: type === "touchEnd" ? [] : [{ ...start, x: start.x + dx }],
      });
    const move = async (dx) => {
      if (touch) await send("touchMove", dx);
      else await page.mouse.move(start.x + dx, start.y, { steps: 3 });
      await settle();
    };
    if (touch) await send("touchStart");
    else {
      await page.mouse.move(start.x, start.y);
      await page.mouse.down();
    }
    if (!beforeMove) await move(-40);
    const old = await bounds();
    if (exit) {
      await page.keyboard.press("Escape");
      await settle();
      await move(-80);
      await move(-96);
      if (touch) await send("touchEnd");
      else await page.mouse.up();
      if (await dialog.isVisible()) await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "hidden" });
      await openStudio();
      await row("a").waitFor();
      console.log({ touch, beforeMove, errors });
      assert.deepEqual(errors, []);
      assert.equal((await read()).revision, 2);
      assert.ok(await btn("预览更改").isDisabled());
      return;
    }
    await save(reduced);
    await refresh();
    await page.getByText(/项目已更改，请返回时间轴/).waitFor();
    const resume = async () => {
      await save(orig, { restoreDeleted: true });
      await refresh();
      await row("a").waitFor();
      if (await btn("核对新版本").isVisible()) {
        await btn("核对新版本").click();
        await btn("重算并核对").click();
      }
      await settle();
    };
    if (restore) await resume();
    await move(-80);
    await move(-96);
    if (touch) await send("touchEnd");
    else await page.mouse.up();
    if (!restore) await resume();
    await settle();
    const after = await bounds();
    console.log({ touch, beforeMove, restore, old, after, errors });
    assert.deepEqual(errors, []);
    assert.deepEqual(after, old);
    assert.equal((await read()).revision, 4);
    await btn("预览更改").click();
    await btn("确认保存").click();
    await dialog.waitFor({ state: "hidden" });
    const latest = await read();
    assert.equal(latest.revision, 5);
    assert.deepEqual(latest.data.projects[0].studio.order, [..."abdc"]);
  },
);
