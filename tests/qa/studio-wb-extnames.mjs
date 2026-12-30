import { studio } from "./studio-wb-fixture.mjs";
import assert from "node:assert/strict";
await studio(
  (p, data) => {
    const [a, b] = p.rootTasks;
    a.start = "2027-01-04";
    b.start = "2027-01-05";
    for (const [id, name] of [
      ["ext1", "前端项目"],
      ["ext2", "后端项目"],
    ]) {
      data.projects.push({
        ...p,
        id,
        name,
        rootTasks: [{ ...a, id: id + "a", name: "开发" }],
      });
    }
    b.predecessors = [
      { id: "ext1a", lag: 0 },
      { id: "ext2a", lag: 0 },
    ];
  },
  async ({ btn, dialog }) => {
    await btn("依赖 2").click();
    const pairs = await dialog.locator(".studioPair").allInnerTexts();
    console.log(pairs);
    assert.equal(pairs.length, 2);
    assert.notEqual(...pairs);
    for (const name of ["前端项目", "后端项目"])
      assert.ok(pairs.some((s) => s.includes(name)));
  },
);
