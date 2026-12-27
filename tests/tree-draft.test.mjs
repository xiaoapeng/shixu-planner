import test from "node:test";
import assert from "node:assert/strict";
import {
  applyNodeDraft,
  draftChanges,
  draftTarget,
  mergeDraft,
  restoreField,
} from "../src/ui/draft.ts";
import { issueDraft } from "../src/integrations/issues.ts";
import { indexTree } from "../src/domain/tree.ts";

const task = {
  id: "t",
  name: "登录页",
  owner: "u1",
  start: "",
  days: 2,
  rate: 1,
};
const parent = { id: "f", name: "登录", color: 1, tasks: [] };
const nested = {
  id: "n",
  name: "账号",
  parentId: "f",
  color: 2,
  tasks: [task],
};

test("阶段截止独立合并，汇总和执行项均可保存、解决冲突和解除", () => {
  for (const base of [task, nested]) {
    const phaseDeadline = { id: "phase", advance: 2 };
    const local = { ...base, phaseDeadline };
    assert.deepEqual(draftChanges(base, local), ["phaseDeadline"]);
    assert.deepEqual(draftChanges(local, structuredClone(local)), []);
    const latest = { ...base, milestoneId: "release" };
    const merged = mergeDraft(base, local, latest);
    assert.deepEqual(merged.conflicts, []);
    assert.deepEqual(merged.draft, { ...latest, phaseDeadline });
    const remote = { ...latest, phaseDeadline: { id: "other", advance: 0 } };
    const conflict = mergeDraft(base, local, remote);
    assert.deepEqual(conflict.conflicts, ["phaseDeadline"]);
    assert.deepEqual(
      restoreField(conflict.draft, remote, "phaseDeadline"),
      remote,
    );
    const p = structuredClone({ id: "p", features: [parent, nested] });
    const options = {
      original: base === task ? "n" : "f",
      parent: base === task ? "n" : "f",
      tree: true,
    };
    const saved = base === task ? p.features[1].tasks[0] : p.features[1];
    applyNodeDraft(p, local, options);
    assert.deepEqual(saved.phaseDeadline, phaseDeadline);
    applyNodeDraft(p, base, options);
    assert.equal(saved.phaseDeadline, undefined);
  }
});

test("根任务与嵌套汇总只允许在原父节点、项目和节点形态均未变时写回", () => {
  const p = {
    id: "p",
    features: [parent, { ...nested, tasks: [] }],
    rootTasks: [task],
  };
  assert.equal(draftTarget(p, "p", "t", ""), task);
  assert.equal(draftTarget(p, "p", "t", "f"), undefined);
  assert.equal(draftTarget(p, "other", "t", ""), undefined);
  assert.equal(draftTarget(p, "p", "n", "f", "feature"), p.features[1]);
  assert.equal(draftTarget(p, "p", "n", "", "feature"), undefined);
  assert.equal(draftTarget(p, "p", "n", "f"), undefined);
  assert.equal(draftTarget(p, "p", "t", "", "feature"), undefined);
});

test("树类型、汇总负责人和基线逐项合并，继承最新顺序和子项", () => {
  const base = { ...nested, order: 1 };
  const local = { ...base, owner: "u1", kind: "需求", baseline: "2027-01-07" };
  const latest = {
    ...base,
    name: "新名称",
    tasks: [],
    order: 2,
    kind: "L1",
    owner: "u2",
  };
  const result = mergeDraft(base, local, latest);
  assert.deepEqual(result.draft, {
    ...local,
    name: latest.name,
    order: 2,
    tasks: [],
  });
  assert.deepEqual(result.conflicts.sort(), ["kind", "owner"]);
  const accepted = restoreField(result.draft, latest, "owner");
  assert.equal(accepted.owner, "u2");
  assert.equal(accepted.baseline, local.baseline);
  assert.deepEqual(draftChanges(base, { ...base, order: 5 }), []);
  assert.deepEqual(
    draftChanges(task, { ...task, owner: "u2", kind: "子任务" }).sort(),
    ["kind", "schedule"],
  );
});

test("工单只引用实际父节点，根节点不携带虚构父编号", () => {
  assert.deepEqual(issueDraft("g", "p", nested).source, {
    group: "g",
    project: "p",
    id: "n",
    parentId: "f",
  });
  assert.deepEqual(issueDraft("g", "p", "", task).source, {
    group: "g",
    project: "p",
    id: "t",
  });
  assert.equal(issueDraft("g", "p", "n", task).source.parentId, "n");
  assert.equal(issueDraft("g", "p", nested, task).source.parentId, "n");
});

test("旧节点按默认类型显示，单独改名不会写入层级和顺序字段", () => {
  const p = structuredClone({
    id: "p",
    features: [{ ...parent, tasks: [task] }],
  });
  const base = p.features[0];
  const expected = structuredClone(p);
  expected.features[0].name = "改名";
  applyNodeDraft(
    p,
    { ...base, name: "改名", kind: "L2" },
    { tree: true, original: "", parent: "" },
  );
  applyNodeDraft(
    p,
    { ...task, kind: "L3" },
    { tree: true, original: "f", parent: "f" },
  );
  assert.deepEqual(p, expected);
});

test("新版保存支持根任务、嵌套创建和移到末尾，保留子树和同级顺序，删除只影响选中子树", () => {
  const p = structuredClone({ id: "p", features: [parent, nested] });
  const root = { ...task, id: "r", kind: "需求" };
  applyNodeDraft(p, root, { tree: true, parent: "" });
  assert.equal(p.rootTasks[0].id, root.id);
  applyNodeDraft(
    p,
    { ...parent, id: "s", kind: "迭代" },
    { tree: true, parent: "n" },
  );
  applyNodeDraft(
    p,
    { ...root, owner: "u2" },
    { tree: true, original: "", parent: "n" },
  );
  assert.equal(p.rootTasks.length, 0);
  assert.deepEqual(
    indexTree(p)
      .byId.get("n")
      .children.map((n) => n.id),
    ["t", "s", "r"],
  );
  applyNodeDraft(
    p,
    { ...nested, tasks: [], owner: "u2", baseline: "2027-01-08" },
    { tree: true, original: "f", parent: "" },
  );
  assert.deepEqual(
    indexTree(p)
      .byId.get("n")
      .leaves.map((t) => t.id),
    ["t", "r"],
  );
  assert.equal(indexTree(p).byId.get("n").feature.owner, "u2");
  applyNodeDraft(p, nested, {
    tree: true,
    original: "",
    parent: "",
    deleting: true,
  });
  assert.deepEqual(
    indexTree(p).rows.map((n) => n.id),
    ["f"],
  );
});

test("旧版兼容 L2 和 L3 修改、移动，拒绝扩展字段、根任务和嵌套汇总，不生成新字段", () => {
  const p = structuredClone({
    id: "p",
    features: [parent, { ...nested, parentId: undefined }],
  });
  applyNodeDraft(
    p,
    { ...task, name: "新版登录" },
    { tree: false, original: "n", parent: "f" },
  );
  assert.deepEqual(p.features[0].tasks, [{ ...task, name: "新版登录" }]);
  assert.deepEqual(p.features[1].tasks, []);
  assert.equal(p.rootTasks, undefined);
  for (const [draft, dest] of [
    [{ ...task, id: "new" }, ""],
    [{ ...parent, id: "child" }, "f"],
    [{ ...task, id: "c", kind: "L1" }, "f"],
  ]) {
    assert.throws(() =>
      applyNodeDraft(p, draft, { tree: false, parent: dest }),
    );
  }
});

test("提交前阻止环、移入叶节点、已移动目标、过期删除和非法类型", () => {
  const p = structuredClone({ id: "p", features: [parent, nested] });
  const before = structuredClone(p);
  for (const [item, original, parentId, deleting] of [
    [parent, "", "n"],
    [nested, "f", "t"],
    [task, "f", "f"],
    [nested, "", "", true],
    [{ ...task, id: "" }, undefined, ""],
    [{ ...task, id: "p" }, undefined, ""],
    [{ ...task, id: "f" }, undefined, ""],
    [{ ...task, kind: "   " }, "n", "n"],
    [{ ...task, kind: "长".repeat(21) }, "n", "n"],
  ]) {
    assert.throws(() =>
      applyNodeDraft(p, item, {
        tree: true,
        original,
        parent: parentId,
        deleting,
      }),
    );
    assert.deepEqual(p, before);
  }
});
