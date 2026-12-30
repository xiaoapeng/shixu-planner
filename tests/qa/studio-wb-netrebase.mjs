import { studio } from "./studio-wb-fixture.mjs";
import assert from "node:assert/strict";
for (const mixed of [false, true])
  await studio(
    (p) => {
      p.studio = { order: ["a", "b", "c", "d"], batches: [], fixed: [] };
    },
    async ({ row, read, dialog, btn, save, rebase }) => {
      const before = await read();
      if (mixed) {
        await row("c").locator(".studioPick").click();
        await btn("分给周宁").click();
      }
      const a = row("a").locator(".studioRank");
      await a.press("ArrowDown");
      await a.press("ArrowUp");
      before.data.projects[0].studio.order = ["c", "b", "d", "a"];
      await save(before.data);
      await rebase();
      if (await btn("预览更改").isEnabled()) {
        await btn("预览更改").click();
        console.log(await dialog.locator(".studioPanelBody").innerText());
        if (await btn("确认保存").isEnabled()) {
          await btn("确认保存").click();
          await dialog
            .page()
            .locator('.studioShell[aria-busy="true"]')
            .waitFor({ state: "hidden" });
        }
      }
      const after = await read();
      console.log(after.data.projects[0].studio.order);
      assert.deepEqual(
        after.data.projects[0].studio.order,
        before.data.projects[0].studio.order,
      );
      console.log("版本", before.revision, after.revision);
      assert.equal(after.revision, before.revision + (mixed ? 2 : 1));
      if (mixed) assert.equal(after.data.projects[0].rootTasks[2].owner, "p2");
    },
  );
// A different task retains its genuine priority edit while A's changes cancel.
await studio(
  (p) => {
    p.studio = { order: ["a", "b", "c", "d"], batches: [], fixed: [] };
  },
  async ({ row, read, save, rebase, order, btn }) => {
    await row("c").locator(".studioRank").press("ArrowDown");
    const a = row("a").locator(".studioRank");
    await a.press("ArrowDown");
    await a.press("ArrowUp");
    assert.deepEqual(await order(), ["a", "b", "d", "c"]);
    const newer = await read();
    newer.data.projects[0].studio.order = ["b", "a", "c", "d"];
    await save(newer.data);
    await rebase();
    if (await btn("预览更改").isEnabled())
      assert.deepEqual(
        await order(),
        ["b", "a", "d", "c"],
        "保留 C 下移，A 和 B 应沿用远端顺序",
      );
  },
);
