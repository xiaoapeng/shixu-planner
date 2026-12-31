import { studio } from "./studio-wb-fixture.mjs";
import assert from "node:assert/strict";
// A cancelled touch or Escape must remove the provisional path and target.
// The old wire remains inspectable and a subsequent drag can be committed.
process.env.WB_MOBILE = "1";
if (!process.env.WB_ENGINE || process.env.WB_ENGINE === "chromium")
  await studio(
    (p) => {
      for (const [i, t] of p.rootTasks.entries())
        Object.assign(t, {
          start: "2027-01-0" + [1, 4, 5, 5][i],
          owner: "p" + i,
        });
      p.rootTasks[1].predecessors = [{ id: "a", lag: 0 }];
      p.studio = { order: [..."abcd"], batches: [], fixed: [] };
    },
    async ({ page, row, btn, read, dialog }) => {
      const settle = () =>
        page.evaluate(
          () =>
            new Promise((r) =>
              requestAnimationFrame(() => requestAnimationFrame(r)),
            ),
        );
      await settle();
      const cdp = await page.context().newCDPSession(page);
      const touch = (phase, ...touchPoints) =>
        cdp.send("Input.dispatchTouchEvent", {
          type: "touch" + phase,
          touchPoints,
        });
      const center = async (el) => {
        const b = await el.boundingBox();
        return { x: b.x + b.width / 2, y: b.y + b.height / 2, id: 1 };
      };
      const pin = await center(row("a").locator(".studioPin"));
      const bar = await center(row("c").locator(".studioBar"));
      const end = await center(row("d").locator(".studioBar"));
      const src = () => dialog.locator(".studioEdges .preview[d]").count();
      const marker = () =>
        dialog.locator(".studioRow.aim").getAttribute("data-studio-task");
      for (const phase of ["cancel", "escape", "commit"]) {
        await touch("Start", pin);
        await touch("Move", bar);
        await touch("Move", { ...bar, x: bar.x + 2 });
        await settle();
        assert.equal(await marker(), "c");
        assert.equal(await src(), 1);
        await touch("Move", end);
        await settle();
        assert.equal(await marker(), "d");
        if (phase === "escape") await page.keyboard.press("Escape");
        await touch(phase === "cancel" ? "Cancel" : "End");
        await settle();
        assert.equal(await src(), 0);
        assert.equal(await dialog.locator(".studioRow.aim").count(), 0);
        assert.equal(
          await dialog.locator("[data-studio-edge]").count(),
          phase === "commit" ? 2 : 1,
        );
        assert.equal(await btn("预览更改").isEnabled(), phase === "commit");
      }
      await btn("预览更改").tap();
      await btn("确认保存").tap();
      await dialog.waitFor({ state: "hidden" });
      const result = await read();
      const [, b, c, d] = result.data.projects[0].rootTasks;
      assert.equal(result.revision, 3);
      assert.equal(b.predecessors[0].id, "a");
      assert.equal(c.predecessors, undefined);
      assert.equal(d.predecessors[0].id, "a");
      console.log(
        "触摸连线在系统取消、Esc及连续改选目标后均正确，保存只新增最后一条依赖",
      );
    },
  );
