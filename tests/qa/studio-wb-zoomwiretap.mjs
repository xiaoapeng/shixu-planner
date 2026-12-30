import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
process.env.WB_MOBILE = "1";
const failed = [];
for (const adjacent of [true, false])
  await studio(
    (p, data) => {
      data.calendar["2027-02-01"] = false;
      const [a, b, c, d] = p.rootTasks;
      Object.assign(a, { owner: "p2", start: "2027-01-29" });
      Object.assign(adjacent ? b : d, {
        owner: "p0",
        start: "2027-02-02",
        predecessors: [{ id: "a", lag: 0 }],
      });
      if (!adjacent) {
        Object.assign(b, { owner: "p0", start: "2027-01-15", days: 8 });
        Object.assign(c, { owner: "p2", start: "2027-02-03", days: 12 });
      }
    },
    async ({ page, row, dialog, btn, read }) => {
      await row("a").locator(".studioName").tap();
      const input = dialog.getByLabel("批次起点"),
        initial = await input.inputValue();
      for (const mode of ["全局", "月", "周"])
        for (const rest of [false, true]) {
          await btn(mode).tap();
          await dialog.getByLabel("休息日").setChecked(rest);
          await page.evaluate(
            () =>
              new Promise((r) =>
                requestAnimationFrame(() => requestAnimationFrame(r)),
              ),
          );
          const hit = dialog.locator("[data-studio-edge] path.hit");
          const at = await hit.evaluate((p) => {
            const pt = p
              .getPointAtLength(p.getTotalLength() / 2)
              .matrixTransform(p.getScreenCTM());
            const el = document.elementFromPoint(pt.x, pt.y);
            return {
              x: pt.x,
              y: pt.y,
              inside: el === p,
              cover: el?.getAttribute("class"),
            };
          });
          await page.touchscreen.tap(at.x, at.y);
          const pair = dialog.locator(".studioPair");
          const title = await pair.innerText({ timeout: 1200 }).catch(() => "");
          if (
            !title.includes("任务a") ||
            !title.includes(adjacent ? "任务b" : "任务d")
          )
            failed.push({ adjacent, mode, rest, at, title });
          if (await pair.count()) await page.keyboard.press("Escape");
          assert.equal(await input.inputValue(), initial);
        }
      assert.equal((await read()).revision, 2);
      assert.ok(await btn("预览更改").isDisabled());
    },
  );
console.log({ failed });
assert.deepEqual(failed, []);
