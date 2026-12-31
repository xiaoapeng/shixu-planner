import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const pick = !!process.env.STUDIO_DRAG_PICK;
const handle = !!process.env.STUDIO_DRAG_HANDLE;
const fixed = !!process.env.STUDIO_DRAG_FIXED;
const touch = process.env.WB_MOBILE === "1";
await studio(
  (p) => {
    p.from = "2027-01-04";
    p.to = "2027-02-18";
    Object.assign(p.rootTasks[0], { owner: "p0", start: "2027-01-04" });
    p.studio = { order: [..."abcd"], batches: [["a"]], fixed: [] };
  },
  async ({ page, row, dialog, btn, read }) => {
    await row("c").locator(".studioRank").press("ArrowDown");
    await row("a").locator(".studioName").click();
    await btn("日").click();
    const trigger = btn(fixed ? "单项操作" : "预览更改");
    const bar = row(pick ? "b" : "a").locator(
      pick ? ".studioPick" : handle ? ".studioHandle" : ".studioBar",
    );
    const r = await bar.boundingBox({ timeout: 2000 });
    const start = { x: r.x + r.width / 2, y: r.y + r.height / 2, id: 1 };
    const dev = touch ? await page.context().newCDPSession(page) : null;
    const send = (type, dx = 0) =>
      dev.send("Input.dispatchTouchEvent", {
        type: "touch" + type,
        touchPoints: type === "End" ? [] : [{ ...start, x: start.x + dx }],
      });
    const dx = pick
      ? 10
      : (touch ? 35 : 140) +
        (handle
          ? (await row("a").locator(".studioBar").boundingBox()).x - r.x
          : 0);
    const end = handle ? dx + (touch ? 35 : 140) : dx * 2;
    if (touch) {
      await trigger.focus();
      await send("Start");
      await send("Move", dx);
    } else {
      await page.mouse.move(start.x, start.y);
      await page.mouse.down();
      await page.mouse.move(start.x + dx, start.y, { steps: 4 });
    }
    let count = 0;
    while (
      !(await trigger.evaluate((e) => e === document.activeElement)) &&
      count++ < 65
    )
      await page.keyboard.press("Shift+Tab");
    console.log({ touch, start, count });
    assert.ok(count < 65);
    await page.keyboard.press("Enter");
    if (fixed) {
      await btn("将本项设为固定投入").press("Enter");
      await dialog.getByLabel("每工作日投入（人日）").fill("0.23");
    }
    const panel = dialog.locator(
      fixed ? ".studioPanel.fixed" : ".studioPanel.changes",
    );
    await panel.waitFor({ timeout: 2000 });
    const before = await panel.innerText();
    if (pick)
      assert.equal(
        await dialog.locator('.studioPick[aria-pressed="true"]').count(),
        0,
      );
    if (touch) {
      await send("Move", end);
      await send("End");
    } else {
      await page.mouse.move(start.x + end, start.y, { steps: 3 });
      await page.mouse.up();
    }
    await page.evaluate(
      () =>
        new Promise((r) =>
          requestAnimationFrame(() => requestAnimationFrame(r)),
        ),
    );
    const after = (await panel.isVisible()) ? await panel.innerText() : null;
    if (!after) {
      console.log(
        "panel closed",
        await dialog.getByLabel("批次起点").inputValue(),
      );
      await btn("预览更改").click();
      console.log(
        "reopened",
        await dialog.locator(".studioPanel.changes").innerText(),
      );
    }
    console.log({ before, after });
    assert.equal((await read()).revision, 2);
    assert.equal(after, before);
    if (fixed)
      assert.equal(
        await dialog.getByLabel("每工作日投入（人日）").inputValue(),
        "0.23",
      );
    await page.keyboard.press("Escape");
    await btn("撤销").click();
    assert.equal(await btn("预览更改").isDisabled(), true);
  },
);
