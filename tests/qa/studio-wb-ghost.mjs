import { studio } from "./studio-wb-fixture.mjs";
import assert from "node:assert/strict";
await studio(
  (p) => {
    p.rootTasks[0].owner = "p2";
    Object.assign(p.rootTasks[1], {
      owner: "p2",
      days: 5,
      start: "2027-01-04",
    });
    p.studio = {
      order: ["a", "b", "c", "d"],
      batches: [["a"]],
      fixed: [{ id: "b", from: "2027-01-04", to: "2027-01-08", rate: 1 }],
    };
  },
  async ({ row, dialog, page, btn }) => {
    const bar = row("a").locator(".studioBar");
    const reset = async () => {
      await row("a").locator(".studioName").click();
      await dialog.getByLabel("批次起点").fill("2027-01-04");
      assert.match(await bar.getAttribute("title"), /2027-01-11/);
    };
    await reset();
    await bar.press("ArrowRight");
    const key = await bar.getAttribute("title");
    await btn("撤销").click();
    await reset();
    await bar.evaluate((el) => {
      const v = el.closest(".studioView"),
        head = v.querySelector(".studioLabelHead");
      const rect = el.getBoundingClientRect(),
        left = head.getBoundingClientRect().right,
        right = v.getBoundingClientRect().right;

      v.scrollLeft += rect.left - (left + (right - left) / 3);
    });
    const r = await bar.boundingBox(),
      x = r.x + r.width / 2,
      y = r.y + r.height / 2;
    const step = (
      await dialog.locator('[data-studio-day="2027-01-11"]').boundingBox()
    ).width;
    const hit = await bar.evaluate((el) => {
      const r = el.getBoundingClientRect();
      return el.contains(
        document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2),
      );
    });
    console.log({ hit, x, y, step, width: page.viewportSize().width });
    assert.ok(hit);
    assert.ok(x + step < page.viewportSize().width);
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + step, y, { steps: 7 });
    await page.mouse.up();
    const pointer = await bar.getAttribute("title");
    console.log({ key, pointer });
    assert.match(pointer, /2027-01-12/);
    assert.equal(key, pointer);
  },
);
