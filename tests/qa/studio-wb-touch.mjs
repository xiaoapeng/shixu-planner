import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
process.env.WB_MOBILE = "1";
if (!process.env.WB_ENGINE || process.env.WB_ENGINE === "chromium")
  await studio(
    (p) => {
      Object.assign(p.rootTasks[0], { owner: "p2", start: "2027-01-01" });
      p.studio = { order: ["a", "b", "c", "d"], batches: [["a"]], fixed: [] };
    },
    async ({ page, btn, row, order, read, dialog }) => {
      const cdp = await page.context().newCDPSession(page);
      const touch = (type, ...points) =>
        cdp.send("Input.dispatchTouchEvent", {
          type: "touch" + type,
          touchPoints: points.map(({ x, y }, i) => ({ x, y, id: i + 1 })),
        });
      const center = async (locator) => {
        const r = await locator.boundingBox();
        const point = { x: r.x + r.width / 2, y: r.y + r.height / 2 };
        assert.ok(
          await locator.evaluate(
            (e, { x, y }) => e.contains(document.elementFromPoint(x, y)),
            point,
          ),
        );
        return point;
      };
      const drag = async (from, to, cancel = false) => {
        await touch("Start", from);
        for (let n = 1; n <= 8; n++)
          await touch("Move", {
            x: from.x + ((to.x - from.x) * n) / 8,
            y: from.y + ((to.y - from.y) * n) / 8,
          });
        await touch(cancel ? "Cancel" : "End");
        await dialog
          .locator("[data-gesture-active=true]")
          .waitFor({ state: "hidden" });
      };
      const before = await read();
      const rank = (id) => row(id).locator(".studioRank");
      for (const cancel of [true, false]) {
        await drag(await center(rank("d")), await center(rank("c")), cancel);
        assert.deepEqual(
          await order(),
          cancel ? ["a", "b", "c", "d"] : ["a", "b", "d", "c"],
        );
      }
      await btn("撤销").tap();
      const bar = row("a").locator(".studioBar");
      for (const cancel of [true, false]) {
        const pt = await center(bar);
        await drag(pt, { x: pt.x + 34, y: pt.y }, cancel);
        console.log(cancel, await bar.getAttribute("title"));
        assert.match(
          await bar.getAttribute("title"),
          cancel ? /2027-01-01/ : /2027-01-04/,
        );
      }
      await drag(
        await center(row("b").locator(".studioPick")),
        await center(row("d").locator(".studioPick")),
      );
      assert.equal(
        await dialog.locator('.studioPick[aria-pressed="true"]').count(),
        3,
      );
      await btn("分给林晓").tap();
      assert.equal(await dialog.locator(".studioHandle").count(), 2);
      assert.equal((await read()).revision, before.revision);
      await cdp.detach();
    },
  );
else console.log("Chromium 专项，其他浏览器跳过");
