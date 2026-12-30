import { studio } from "./studio-wb-fixture.mjs";
import assert from "node:assert/strict";
await studio(
  () => {},
  async ({ row, order, save, read, rebase, btn }) => {
    await row("a").locator(".studioRank").press("ArrowDown");
    const expected = ["b", "a", "c", "d"];
    assert.deepEqual(await order(), expected);
    const latest = await read();
    latest.data.projects[0].studio = {
      order: expected,
      batches: [],
      fixed: [],
    };
    await save(latest.data);
    await rebase();
    console.log("重算后", await order());
    if (await btn("预览更改").isEnabled()) {
      await btn("预览更改").click();
      await btn("确认保存").click();
      await btn("确认保存").waitFor({ state: "hidden" });
    }
    const result = await read();
    console.log(result.revision, result.data.projects[0].studio);
    assert.deepEqual(result.data.projects[0].studio.order, expected);
  },
);
