import { studio } from "./studio-wb-fixture.mjs";
import assert from "node:assert/strict";
await studio(
  (p) => {
    p.rootTasks[1].owner = p.rootTasks[2].owner = "p2";
  },
  async ({ btn, row, read, save, order, rebase, dialog }) => {
    await btn("连依赖").click();
    for (const id of ["a", "b"]) await row(id).locator(".studioName").click();
    await btn("依赖 1").waitFor();
    assert.deepEqual(await order(), ["a", "b", "c", "d"]);
    const latest = await read();
    latest.data.projects[0].studio = {
      order: ["b", "c", "d", "a"],
      batches: [["b", "c"]],
      fixed: [],
    };
    await save(latest.data);
    await rebase();
    await btn("调序并连线").waitFor();
    assert.equal(
      await dialog.locator(".studioPanelBody .studioPair").count(),
      4,
    );
    assert.deepEqual(await order(), ["a", "b", "c", "d"]);
    await btn("取消").click();
    assert.deepEqual((await read()).data.projects[0].studio.order, [
      "b",
      "c",
      "d",
      "a",
    ]);
    await btn("核对新版本").click();
    await btn("重算并核对").click();
    await btn("调序并连线").click();
    assert.deepEqual(await order(), ["d", "a", "b", "c"]);
    assert.equal((await read()).revision, latest.revision + 1);
  },
);
