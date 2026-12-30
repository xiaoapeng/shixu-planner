import { studio } from "./studio-wb-fixture.mjs";
import assert from "node:assert/strict";
await studio(
  (p) => {
    const [a, b, c, d] = p.rootTasks;
    d.start = "2027-01-12";
    a.start = "2027-01-05";
    b.owner = c.owner = "p2";
    b.start = "2027-01-11";
    c.start = "2027-01-04";
    p.studio = {
      order: ["a", "b", "c", "d"],
      batches: [["b", "c"]],
      fixed: [],
    };
  },
  async ({ row, btn, dialog, read, page }) => {
    await btn("折叠A批").click();
    const track = row("b").locator(".studioBar");
    const label = await track.getAttribute("aria-label");
    const pin = await row("a").locator(".studioPin").boundingBox();
    const target = await track.boundingBox();
    await page.mouse.move(pin.x + pin.width / 2, pin.y + pin.height / 2);
    await page.mouse.down();
    await page.mouse.move(target.x + 12, target.y + target.height / 2, {
      steps: 12,
    });
    await page.mouse.up();
    const created = await btn("依赖 1").isVisible();
    console.log({
      label,
      created,
      status: await dialog.locator(".studioStatus").innerText(),
    });

    assert.equal(created, false);
    await row("c").locator(".studioName").waitFor();
    await row("b").locator(".studioName").click();
    await btn("依赖 1").waitFor();
    if (await btn("结束连线").isVisible()) await btn("结束连线").click();
    await btn("折叠A批").click();
    await btn("连依赖").click();
    await row("b").locator(".studioName").click();
    await row("c").locator(".studioName").waitFor();
    assert.equal(await btn("依赖 1").count(), 1);
    await row("c").locator(".studioName").click();
    await row("d").locator(".studioName").click();
    await btn("依赖 2").waitFor();
    await btn("预览更改").click();
    await btn("确认保存").click();
    await dialog.waitFor({ state: "hidden" });
    const [a, b, c, d] = (await read()).data.projects[0].rootTasks;
    assert.equal(a.predecessors, undefined);
    assert.equal(b.predecessors[0].id, "a");
    assert.equal(c.predecessors, undefined);
    assert.equal(d.predecessors[0].id, "c");
  },
);
