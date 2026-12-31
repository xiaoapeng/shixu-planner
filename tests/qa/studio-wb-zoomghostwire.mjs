import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const mobile = process.env.WB_MOBILE === "1";
const folded = !process.env.STUDIO_WIRE_OPEN;
await studio(
  (p) => {
    p.to = "2027-01-31";
    const [a, b, c] = p.rootTasks;
    Object.assign(a, { owner: "p0", start: "2027-01-18" });
    b.owner = c.owner = "p2";
    c.predecessors = [{ id: "a", lag: 0 }];
    p.studio = { order: [..."abcd"], batches: [["b", "c"]], fixed: [] };
  },
  async ({ page, btn, dialog, row, read }) => {
    const before = await read();
    if (folded) await btn("折叠A批").click();
    await row(folded ? "b" : "c")
      .locator(".studioName")
      .click();
    await dialog.getByLabel("批次起点").fill("2027-01-19");
    await dialog.getByLabel("只看相关连线").check();
    await btn("全局").click();
    const line = dialog.locator("[data-studio-edge] path.hit");
    const state = async () => ({
      risk:
        (await dialog.locator(".studioStatus button").allTextContents())[0] ??
        "0 项需核对",
      ghost: await dialog.locator(".studioBar.ghost").count(),
      line: await line.getAttribute("d"),
    });
    const start = await state();
    const point = await line.evaluate((e) => {
      const p = e
        .getPointAtLength(e.getTotalLength() / 2)
        .matrixTransform(e.getScreenCTM());
      return [Math.round(p.x), Math.round(p.y)];
    });
    if (mobile) await page.touchscreen.tap(...point);
    else await page.mouse.click(...point);
    const detail = await dialog.locator(".studioPair").innerText();
    const during = await state();
    await page.keyboard.press("Escape");
    await dialog.locator(".studioPair").waitFor({ state: "hidden" });
    const end = await state();
    console.log({ mobile, folded, start, during, detail, end });
    assert.equal((await read()).revision, before.revision);
    assert.deepEqual(start, end);
    assert.match(start.risk, /^0 /);
    assert.doesNotMatch(detail, /需核对日期/);
    assert.equal(during.risk, start.risk);
    assert.equal(during.ghost, start.ghost);
  },
  "2027-01-14",
);
