import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
process.env.WB_MOBILE = "1";
const failed = [];
const edge = process.env.STUDIO_TAP_CENTURY;
const dates =
  edge === "first"
    ? ["2000-01-03", "2000-01-04"]
    : edge === "last"
      ? ["2099-12-30", "2099-12-31"]
      : ["2027-01-29", "2027-02-02"];
for (const adjacent of [true, false])
  await studio(
    (p, data) => {
      data.calendar["2027-02-01"] = false;
      if (edge) {
        p.marks = ["2000-01-01", "2099-12-31"].map((date, i) => ({
          date,
          id: "m" + i,
          name: "边界" + i,
          color: i,
        }));
        if (edge === "first") {
          p.from = "2000-01-01";
          p.to = "2000-03-31";
        }
        if (edge === "last") {
          p.from = "2099-10-01";
          p.to = "2099-12-31";
        }
      }
      const [a, b, c, d] = p.rootTasks;
      Object.assign(a, { owner: "p2", start: dates[0] });
      Object.assign(adjacent ? b : d, {
        owner: "p0",
        start: dates[1],
        predecessors: [{ id: "a", lag: 0 }],
      });
      if (!adjacent && !edge) {
        Object.assign(b, { owner: "p0", start: "2027-01-15", days: 8 });
        Object.assign(c, { owner: "p2", start: "2027-02-03", days: 12 });
      }
    },
    async ({ page, row, dialog, btn, read }) => {
      await row("a").locator(".studioName").tap();
      const input = dialog.getByLabel("批次起点"),
        initial = await input.inputValue();
      for (const mode of edge ? ["全局"] : ["全局", "月", "周"])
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
    edge === "first" ? "2000-01-01" : "2026-12-30",
  );
console.log({ failed });
assert.deepEqual(failed, []);
