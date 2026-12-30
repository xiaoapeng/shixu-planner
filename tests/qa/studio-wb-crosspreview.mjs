import { studio } from "./studio-wb-fixture.mjs";
import assert from "node:assert/strict";
await studio(
  (p, data) => {
    const q = {
      ...p,
      id: "q",
      name: "后端项目",
      rootTasks: ["x", "z", "y"].map((id) => ({
        ...p.rootTasks[0],
        id,
        name: "开发",
        owner: "p2",
      })),
      studio: { order: ["x", "z", "y"], batches: [["x", "z"]], fixed: [] },
    };
    [
      p.rootTasks[0],
      p.rootTasks[1],
      q.rootTasks[0],
      q.rootTasks[1],
      q.rootTasks[2],
    ].forEach((t, i) => (t.start = "2027-01-0" + [5, 6, 7, 8, 4][i]));
    p.rootTasks[0].predecessors = [{ id: "y", lag: 0 }];
    q.rootTasks[0].predecessors = [{ id: "b", lag: 0 }];
    data.projects.push(q);
  },
  async ({ row, dialog, btn, read }) => {
    await btn("连依赖").click();
    for (const id of ["a", "b"]) await row(id).locator(".studioName").click();
    await btn("预览更改").click();
    const panel = dialog.locator(".studioPanelBody");
    console.log(await panel.innerText());
    const impact = await panel
      .locator(".studioWarn")
      .filter({ hasText: "跨项目依赖" })
      .first()
      .innerText();
    await btn("确认保存").click();
    await dialog.waitFor({ state: "hidden" });
    const q = (await read()).data.projects.find((q) => q.id === "q");
    console.log(q.studio);
    assert.deepEqual(q.studio.order, ["z", "y", "x"]);
    assert.deepEqual(q.studio.batches, [["z"], ["x"]]);
    const labels = impact
      .split("\n")
      .filter((line) => line.includes("优先级"))
      .map((line) => line.split("优先级")[0].trim());
    assert.equal(new Set(labels).size, 3, "预览中被联动的外部同名任务应可区分");
  },
);
