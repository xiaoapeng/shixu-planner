import assert from "node:assert/strict";
import test from "node:test";
import { splitEffort } from "../../src/domain/treeActions.ts";

for (const n of [73, 74, 75]) {
  test("拆分保留合法字符，前缀长度 " + n, () => {
    const name = "测".repeat(n) + "🚀联调";
    const project = {
      id: "proj",
      features: [],
      phases: [],
      marks: [],
      rootTasks: [{ id: "job", name, owner: "", days: 2, rate: 1, start: "" }],
    };
    const branch = splitEffort(project, "job", ["one", "two"], 1, {});
    assert.equal(branch.name, name);
    for (const task of branch.tasks) {
      assert.ok(task.name.length <= 80);
      assert.ok(task.name.isWellFormed(), JSON.stringify(task.name.slice(-8)));
    }
  });
}
