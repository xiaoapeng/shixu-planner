import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const messages = [];
await studio(
  (p) => {
    for (const task of p.rootTasks) task.name = "开发";
    for (const index of [1, 2])
      p.rootTasks[index].predecessors = [{ id: "a", lag: 0 }];
  },
  async ({ row, dialog, btn, read }) => {
    const initial = await read();
    await btn("连依赖").click();
    for (const source of ["b", "c"]) {
      if (await btn("连依赖").isVisible()) await btn("连依赖").click();
      for (const id of [source, "a"])
        await row(id).locator(".studioName").click();
      const text = await dialog.locator(".studioStatus").innerText();
      console.log(source, text);
      assert.match(text, /循环依赖/);
      messages.push(text);
      assert.ok(await btn("预览更改").isDisabled());
    }
    assert.equal((await read()).revision, initial.revision);
  },
);
assert.notEqual(...messages);
