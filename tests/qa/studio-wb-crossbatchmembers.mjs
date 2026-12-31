import { studio } from "./studio-wb-fixture.mjs";
import assert from "node:assert/strict";
await studio(
  (p, data) => {
    p.rootTasks = p.rootTasks.slice(0, 2);
    const [a, b] = p.rootTasks;
    a.start = "2027-01-05";
    b.start = "2027-01-06";
    a.predecessors = [];
    for (const suffix of ["q", "r"]) {
      const ids = ["x", "z", "w", "y"].map((k) => k + suffix);
      const [x, z, w, y] = ids;
      const q = {
        ...p,
        id: suffix,
        name: "后端项目",
        rootTasks: ids.map((id, i) => ({
          id,
          name: "开发",
          owner: "p2",
          days: 0.5,
          rate: 0.5,
          start: "2027-01-0" + [7, 8, 8, 4][i],
        })),
        studio: { order: ids, batches: [[x, z, w]], fixed: [] },
      };
      a.predecessors.push({ id: y, lag: 0 });
      q.rootTasks[0].predecessors = [{ id: "b", lag: 0 }];
      data.projects.push(q);
    }
  },
  async ({ row, dialog, btn, read }) => {
    const before = await read();
    await btn("连依赖").click();
    for (const id of ["a", "b"]) await row(id).locator(".studioName").click();
    await btn("预览更改").click();
    const warnings = dialog
      .locator(".studioPanelBody .studioWarn")
      .filter({ hasText: "跨项目依赖" });
    const info = await warnings.allInnerTexts();
    console.log(info);
    assert.deepEqual(await read(), before);
    await btn("确认保存").click();
    await dialog.waitFor({ state: "hidden" });
    const result = await read();
    assert.equal(result.revision, 3);
    for (const p of result.data.projects.slice(1)) {
      console.log(p.id, p.studio);
      assert.deepEqual(p.studio.batches, [["z" + p.id, "w" + p.id]]);
      assert.deepEqual(
        p.rootTasks,
        before.data.projects.find((q) => q.id === p.id).rootTasks,
      );
    }
    assert.equal(info.length, 2);
    for (const t of info) assert.match(t, /批/);
    assert.notEqual(info[0].split("\n")[0], info[1].split("\n")[0]);
  },
);
