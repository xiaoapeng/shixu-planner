import assert from "node:assert/strict";
import { studio } from "../qa/studio-wb-fixture.mjs";

// The new a → b edge closes a path from each project's y to its x.
// The number of groups can remain the same while their membership changes.
const cases = [
  ["q", "xzwy", "xzw", "x", ["zw"]],
  ["r", "xzwy", "xzw", "x", ["zw"]],
  ["s", "xzy", "xz", "x", []],
  ["t", "xuzwy", "xuzw", "xu", ["zw", "xu"]],
  ["v", "xzy", "xzy", "x", ["zyx"]],
];
await studio(
  (p, data) => {
    p.rootTasks = p.rootTasks.slice(0, 2);
    const [a, b] = p.rootTasks;
    a.start = "2027-01-05";
    b.start = "2027-01-06";
    a.predecessors = [];
    for (const [id, order, group, moving] of cases) {
      const ids = (list) => [...list].map((letter) => letter + id);
      data.projects.push({
        ...p,
        id,
        name: "后端项目",
        rootTasks: [...order].map((letter) => ({
          id: letter + id,
          name: "开发",
          owner: "p2",
          days: 0.05,
          rate: 0.05,
          start: letter === "y" ? "2027-01-04" : "2027-01-07",
          ...(moving.includes(letter)
            ? { predecessors: [{ id: "b", lag: 0 }] }
            : {}),
        })),
        studio: { order: ids(order), batches: [ids(group)], fixed: [] },
      });
      a.predecessors.push({ id: "y" + id, lag: 0 });
    }
  },
  async ({ page, dialog, btn, row, read }) => {
    const initial = await read();
    await btn("连依赖").click();
    for (const id of ["a", "b"]) await row(id).locator(".studioName").click();
    await btn("预览更改").click();
    const projects = dialog.locator(".studioPanelBody .studioWarn").filter({
      hasText: "跨项目依赖",
    });
    await projects.first().waitFor();
    assert.equal(await projects.count(), cases.length);
    assert.match(
      await dialog.locator(".studioPanelBody").innerText(),
      /另影响 5 个项目，其中 4 个批次的成员有变化/,
    );
    for (const [id] of cases) {
      const panel = projects.filter({ hasText: "后端项目 · 编号 " + id });
      assert.equal(await panel.count(), 1, "标题应能区分项目 " + id);
      const lines = (await panel.innerText()).split("\n");
      assert.ok(lines.some((line) => line.includes("优先级")));
      if (id === "v") {
        assert.doesNotMatch(lines.join("\n"), /移出|拆成|解散/);
      } else if (id === "s") {
        assert.ok(lines.some((line) => /解散.*xs.*zs/.test(line)));
      } else if (id === "t") {
        assert.ok(lines.some((line) => /拆成 2 批/.test(line)));
        assert.ok(lines.some((line) => /zt.*wt/.test(line)));
        assert.ok(lines.some((line) => /xt.*ut/.test(line)));
      } else {
        assert.ok(
          lines.some(
            (line) => line.includes("移出") && line.includes("x" + id),
          ),
        );
        assert.ok(
          lines.some(
            (line) =>
              line.includes("同组") &&
              line.includes("z" + id) &&
              line.includes("w" + id),
          ),
        );
      }
      assert.ok(
        await panel.evaluate(
          (node) => node.scrollWidth <= node.clientWidth + 1,
        ),
      );
    }
    await page.keyboard.press("Escape");
    await projects.first().waitFor({ state: "hidden" });
    assert.deepEqual(await read(), initial);
    await btn("预览更改").click();
    await btn("确认保存").click();
    await dialog.waitFor({ state: "hidden" });
    const saved = await read();
    assert.equal(saved.revision, initial.revision + 1);
    for (const [id, , , , groups] of cases) {
      const project = saved.data.projects.find((item) => item.id === id);
      assert.deepEqual(
        project.studio.batches,
        groups.map((group) => [...group].map((letter) => letter + id)),
      );
      assert.deepEqual(
        project.rootTasks,
        initial.data.projects.find((item) => item.id === id).rootTasks,
      );
    }
  },
);
