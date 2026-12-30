import { studio } from "./studio-wb-fixture.mjs";
import assert from "node:assert/strict";
await studio(
  () => {},
  async ({ openStudio, row, dialog, btn, read, order }) => {
    const revision = (await read()).revision;
    const a = row("a").locator(".studioRank");
    const even = ["a", "b", "c", "d"],
      odd = ["b", "a", "c", "d"];
    for (let step = 1; step <= 501; step++) {
      await a.press(step % 2 ? "ArrowDown" : "ArrowUp");
      if (step >= 499) {
        assert.deepEqual(await order(), step % 2 ? odd : even);
        const label = (await dialog.innerText()).split("\n")[2];
        console.log(step, label);
        assert.match(label, step <= 500 ? /本标签页已暂存/ : /仅当前页面/);
      }
    }
    for (let i = 1; i <= 30; i++) {
      await btn("撤销").click();
      assert.deepEqual(await order(), i % 2 ? even : odd);
    }
    assert.equal(await btn("撤销").isEnabled(), false);
    for (let i = 1; i <= 29; i++) await btn("重做").click();
    assert.deepEqual(await order(), even);
    await btn("退出沉浸排期").click();
    await btn("保留并退出").click();
    await openStudio();
    await a.waitFor();
    assert.deepEqual(await order(), even);
    assert.match(await dialog.innerText(), /已恢复本标签页的试排草稿/);
    await btn("退出沉浸排期").click();
    await btn("放弃草稿").click();
    assert.equal((await read()).revision, revision);
    console.log("撤销30步、重做29步、恢复500步、放弃零写入通过");
  },
);
