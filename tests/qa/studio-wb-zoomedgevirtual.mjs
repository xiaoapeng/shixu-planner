import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const rotate = process.env.STUDIO_WIRE_ROTATE === "1";
const n = Number(process.env.STUDIO_WIRE_ROWS || 260);
const id = (i) => (i === 0 ? "a" : "r" + i);
const title = (i) => "工序" + String(i).padStart(4, "0");
const mobile = process.env.WB_MOBILE !== "0";
process.env.WB_MOBILE = mobile ? "1" : "0";
await studio(
  (p) => {
    p.to = rotate ? "2027-02-02" : "2027-01-31";
    if (rotate)
      p.marks = [{ id: "m", name: "验收", date: "2027-02-02", color: 1 }];
    p.rootTasks = Array.from({ length: n }, (_, i) => ({
      id: id(i),
      name: title(i),
      owner: "p" + (i % 3),
      days: 0.01,
      rate: 0.01,
      start: "2027-01-29",
      actual: rotate ? "2027-02-01" : "2027-01-31",
      predecessors: i ? [{ id: id(i - 1), type: "FF", lag: 0 }] : [],
    }));
  },
  async ({ dialog, page, row, btn, read }) => {
    await btn("全局").click();
    const focus = dialog.getByLabel("只看相关连线"),
      rest = dialog.getByLabel("休息日");
    const wires = dialog.locator("[data-studio-edge]");
    const snapshot = await read();
    for (const i of [n - 3, Math.floor(n / 2), 1, n - 2]) {
      await row(id(i)).scrollIntoViewIfNeeded();
      const name = row(id(i)).locator(".studioName");
      await name.waitFor();
      await name.click();
      for (const focused of [true, false]) {
        if (rotate)
          await page.setViewportSize(
            focused ? { width: 844, height: 390 } : { width: 390, height: 844 },
          );
        await focus.setChecked(focused);
        await rest.setChecked(i % 2 === 0);
        await btn("全局").click();
        assert.equal(await wires.count(), focused ? 2 : n - 1);
        const edge = wires
          .filter({ hasText: title(i + 1) })
          .filter({ hasText: title(i) });
        assert.equal(await edge.count(), 1);
        const box = await row(id(i)).boundingBox();
        await dialog.locator(".studioView").evaluate((v, y) => {
          const head = v
              .querySelector(".studioHead")
              .getBoundingClientRect().bottom,
            bottom = v
              .querySelector(".studioBalance")
              .getBoundingClientRect().top;
          v.scrollTop += y - (head + bottom) / 2;
        }, box.y + box.height);
        await page.evaluate(
          () =>
            new Promise((r) =>
              requestAnimationFrame(() => requestAnimationFrame(r)),
            ),
        );
        const pt = await edge.evaluate((g) => {
          const tip = g
            .querySelector("path[transform]")
            .getBoundingClientRect();
          const x = Math.round(tip.x + tip.width / 2),
            y = Math.round(tip.y + tip.height / 2);
          return {
            x,
            y,
            hit:
              document.elementFromPoint(x, y)?.closest("[data-studio-edge]") ===
              g,
          };
        });
        console.log({ n, i, focused, pt });
        assert.ok(pt.hit);
        if (mobile) await page.touchscreen.tap(pt.x, pt.y);
        else await page.mouse.click(pt.x, pt.y);
        const pair = dialog.locator(".studioPair");
        await pair.first().waitFor({ timeout: 2500 });
        assert.equal(await pair.count(), 1);
        const text = await pair.innerText();
        assert.ok(text.includes(title(i)) && text.includes(title(i + 1)), text);
        await page.keyboard.press("Escape");
        await pair.first().waitFor({ state: "hidden" });
      }
    }
    assert.equal((await read()).revision, snapshot.revision);
  },
  rotate ? "2027-02-05" : "2027-02-03",
);
