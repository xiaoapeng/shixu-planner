import test from "node:test";
import assert from "node:assert/strict";
import { readRoute, routePath, resolveProject } from "../src/ui/navigation.ts";

test("项目收藏链接只包含组、项目编号与视图，改名或调序仍按 ID 定位", () => {
  const projects = [
    { id: "b", name: "乙" },
    { id: "a", name: "甲" },
  ];
  for (const view of [
    "时间轴",
    "项目人力",
    "项目复盘",
    "特性树",
    "人力管理",
    "工作日历",
  ]) {
    const route = { group: "g-1", project: "a", view };
    const path = routePath(route);
    assert.deepEqual(readRoute(path.slice(1)), route);
    assert.equal(
      resolveProject(projects, readRoute(path.slice(1)).project),
      "a",
    );
  }
  assert.equal(
    routePath(readRoute("?group=demo&project=alpha&extra=value")),
    "/?group=demo&project=alpha",
  );
  assert.equal(resolveProject(projects, ""), "b");
  assert.equal(resolveProject([], ""), "");
});
test("失效收藏、重复参数和畸形编号不能误开组内第一个项目", () => {
  assert.throws(() => resolveProject([{ id: "b" }], "deleted"), /项目/);
  for (const input of [
    "?group=&project=a",
    "?project=..%2Fa",
    "?project=",
    "?project=a&project=b",
    "?group=a&group=b",
    "?group=%23x",
  ])
    assert.throws(() => readRoute(input), /链接/);
  assert.equal(readRoute("?project=a&view=unknown").view, "时间轴");
});
