import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";

for (const reopen of [false, true]) {
  await studio(
    () => {},
    async ({ openStudio, row, dialog, btn, read, save, rebase, order }) => {
      const edited = ["b", "a", "c", "d"];
      await row("a").locator(".studioRank").press("ArrowDown");
      await row("c").locator(".studioPick").click();
      await btn("分给周宁").click();
      if (reopen) {
        await btn("退出沉浸排期").click();
        await btn("保留并退出").click();
        await openStudio();
        await row("a").waitFor();
      }
      assert.deepEqual(await order(), edited);
      const other = await read();
      const c = other.data.projects[0].rootTasks[2];
      assert.equal(c.owner, "");
      c.owner = "p0";
      await save(other.data);
      const remote = await read();
      await rebase();
      const error = await dialog
        .locator('.studioPanelBody [role="alert"]')
        .innerText();
      assert.match(error, /第\s*2\s*步/);
      await btn("关闭操作面板").click();
      const canUndo = await btn("撤销").isEnabled();
      console.log({ reopen, error, canUndo });
      assert.equal(canUndo, true, "同版本恢复后仍应能撤销失败的第 2 步");
      await btn("撤销").click();
      await rebase();
      assert.deepEqual(await order(), edited, "应保留第 1 步调序");
      await btn("预览更改").click();
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
      const result = await read();
      const project = result.data.projects[0];
      assert.equal(result.revision, remote.revision + 1);
      assert.deepEqual(project.studio.order, edited);
      assert.deepEqual(project.rootTasks, remote.data.projects[0].rootTasks);
    },
  );
}
