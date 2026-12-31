import assert from "node:assert/strict";
import test from "node:test";
import { createStudioBoard } from "../src/ui/studio/draft.ts";

function fixture(name, extra, setup) {
  const from = "2027-01-04";
  const task = (id, name) => ({
    id,
    name,
    owner: id,
    start: from,
    days: 1,
    rate: 1,
  });
  const project = (id, name, rootTasks) => ({
    id,
    name,
    rootTasks,
    from,
    to: "2027-01-31",
    features: [],
    marks: [],
    phases: [],
  });
  const target = task("a", "验收");
  target.predecessors = [
    { id: "b", lag: 0 },
    { id: "ext", lag: 0 },
  ];
  const p = project("p", "主项目", [task("b", name), target]);
  if (extra) {
    p.rootTasks.unshift(task("c", extra));
    target.predecessors.unshift({ id: "c", lag: 0 });
  }
  const q = project("q", "外部", [task("ext", "开发")]);
  const people = ["a", "b", "c", "ext"].map((id) => ({
    id,
    name: id,
    windows: [],
    rate: 1,
  }));
  setup?.(p);
  return {
    p,
    view: createStudioBoard(
      { projects: [p, q], calendar: {}, people },
      p,
      from,
    ),
  };
}

function sourceLabel(board, source) {
  const rule = board.risks.get("a").rules.find((r) => r.id === source);
  return board.predecessorLabel("a", rule);
}

test("风险原因区分本地任务原名和同形的外部前置路径", () => {
  for (const name of ["外部 / 开发", "外部 / 开\u200b发"]) {
    const { p, view } = fixture(name);
    const board = view(p);
    assert.deepEqual(board.issues.get("a"), [
      `前置「主项目 / ${name}」，最早开工 2027-01-05`,
      "前置「外部 / 开发」，最早开工 2027-01-05",
    ]);
  }
});

test("本地前置补全项目路径后再次撞名，三条原因都能区分", () => {
  const { p, view } = fixture("外部 / 开发", "主项目 / 外部 / 开发");
  const board = view(p);
  assert.equal(new Set(board.issues.get("a")).size, 3);
  for (const id of ["b", "c", "ext"])
    assert.equal(sourceLabel(board, id), board.dependencyPath(id));
});

test("无日期冲突时前置摘要仍查重，解除外部依赖后恢复本地短名", () => {
  const { p, view } = fixture("外部 / 开发");
  const next = structuredClone(p);
  const target = next.rootTasks[1];
  target.start = "2027-01-05";
  const board = view(next);
  assert.equal(board.issues.has("a"), false);
  assert.equal(sourceLabel(board, "b"), "主项目 / 外部 / 开发");
  assert.equal(sourceLabel(board, "ext"), "外部 / 开发");
  const unlinked = structuredClone(next);
  unlinked.rootTasks[1].predecessors.pop();
  assert.equal(sourceLabel(view(unlinked), "b"), "外部 / 开发");
});

test("本地短名与外部路径不冲突时保留短名", () => {
  for (const name of ["开发", "本地 / 开发"]) {
    const { p, view } = fixture(name);
    const board = view(p);
    assert.equal(
      board.issues.get("a")[0],
      `前置「${name}」，最早开工 2027-01-05`,
    );
    assert.equal(sourceLabel(board, "b"), name);
  }
});

test("两层同名上级和本项分别约束同一前置，保留三条原因和一条直接连线", () => {
  const { p, view } = fixture("开发", undefined, (p) => {
    const target = p.rootTasks.pop();
    target.predecessors = [{ id: "b", lag: 0 }];
    p.features = [
      {
        id: "group",
        name: "发布",
        tasks: [],
        predecessors: [{ id: "b", lag: 1 }],
      },
      {
        id: "inner",
        parentId: "group",
        name: "发布",
        tasks: [target],
        predecessors: [{ id: "b", lag: 0 }],
      },
    ];
  });
  const board = view(p);
  assert.deepEqual(board.issues.get("a"), [
    "前置「开发」，最早开工 2027-01-05",
    "前置「开发」（继承自「发布 / 发布」），最早开工 2027-01-05",
    "前置「开发」（继承自「发布」），最早开工 2027-01-06",
  ]);
  assert.equal(board.edges.length, 1);
  const next = structuredClone(p);
  next.features[1].tasks[0].predecessors = [];
  const unlinked = view(next);
  assert.equal(unlinked.edges.length, 0);
  assert.deepEqual(unlinked.issues.get("a"), board.issues.get("a").slice(1));
  assert.equal(sourceLabel(unlinked, "b"), "开发（继承自「发布 / 发布」）");
});

test("密集连线只标本项的冲突，不逐边重扫本项与上级的全部风险", () => {
  const count = 200;
  let reads = 0;
  const { p, view } = fixture("开发", undefined, (p) => {
    const target = p.rootTasks.pop();
    const source = p.rootTasks[0];
    p.rootTasks = Array.from({ length: count }, (_, i) => ({
      ...source,
      id: "src" + i,
      name: "开发" + i,
      owner: "",
    }));
    // All predecessors finish on the target's start date. Direct SS
    // constraints are met even where the inherited FS rule is violated.
    target.predecessors = p.rootTasks.map(({ id }, i) => ({
      get id() {
        reads++;
        return id;
      },
      type: i % 2 ? "SS" : "FS",
      lag: 0,
    }));
    p.features = [
      {
        id: "g",
        name: "发布",
        tasks: [target],
        predecessors: p.rootTasks.map(({ id }) => ({ id, lag: 0 })),
      },
    ];
  });
  reads = 0;
  const board = view(p);
  assert.equal(board.edges.length, count);
  assert.equal(board.issues.get("a").length, count + count / 2);
  for (const [i, edge] of board.edges.entries()) {
    assert.equal(edge.id, "src" + i);
    assert.equal(edge.bad, i % 2 === 0);
  }
  assert.ok(reads < count * 30, "前置编号读取次数 " + reads);
});

test("继承的跨项目前置与直接前置同名时仍区分来源和日期状态", () => {
  const { p, view } = fixture("外部 / 开发", undefined, (p) => {
    const target = p.rootTasks.pop();
    target.start = "";
    p.features = [
      {
        id: "g",
        name: "发布",
        tasks: [target],
        predecessors: [target.predecessors.pop()],
      },
    ];
    p.rootTasks[0].start = "";
  });
  assert.deepEqual(view(p).issues.get("a"), [
    "前置「主项目 / 外部 / 开发」日期未定",
    "本项未排期，前置「外部 / 开发」（继承自「发布」），最早开工 2027-01-05",
  ]);
});
