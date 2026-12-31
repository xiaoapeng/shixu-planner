import { today } from "../src/runtime.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { connect } from "../portable/sqlite.mjs";
import { analyze } from "../src/domain/plan.ts";
import { previewCascade, reviewCascade } from "../src/domain/dependencies.ts";
import { trial } from "../src/domain/scenarios.ts";
import { reconcileStudio } from "../src/domain/studioReconcile.ts";
import { splitNode, moveNode } from "../src/domain/tree.ts";
import { makeLeaf, splitEffort } from "../src/domain/treeActions.ts";
import { d1Store } from "../src/server/d1.ts";
import { handle } from "../src/server/service.ts";

const manager = { id: "owner", name: "甲", manager: true, projects: [] };
const editor = { id: "editor", name: "乙", manager: false, projects: ["p"] };
const viewer = { id: "viewer", name: "丙", manager: false, projects: [] };
const features = {
  planning: true,
  featureTree: true,
  dependencyTree: true,
  resources: true,
};
const layout = {
  order: ["a", "b", "c"],
  batches: [["a", "b"]],
  fixed: [{ id: "c", from: "2027-01-04", to: "2027-01-10", rate: 0.1 }],
};
function legacy() {
  const task = {
    id: "a",
    name: "车控",
    owner: "u",
    start: "",
    rate: 1,
    days: 1,
  };
  return {
    calendar: {},
    people: ["u", "v"].map((id) => ({
      id,
      name: id,
      role: "",
      color: 0,
      rate: 1,
      windows: [],
    })),
    projects: [
      {
        id: "p",
        name: "项目",
        from: "2027-01-01",
        to: "2027-01-31",
        phases: [],
        marks: [],
        features: [
          {
            id: "module",
            name: "模块",
            color: 1,
            tasks: [
              task,
              { ...task, id: "b", predecessors: [{ id: "a", lag: 0 }] },
            ],
          },
        ],
        rootTasks: [
          {
            ...task,
            id: "c",
            name: "3C",
            days: 0.5,
            rate: 0.1,
            start: "2027-01-04",
          },
        ],
      },
    ],
  };
}

async function setup(t, hosted = false, seed = legacy()) {
  const dir = mkdtempSync(join(tmpdir(), "shixu-studio-"));
  const file = join(dir, "isolated.sqlite");
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const initial = legacy();
  const db = connect(file);
  await db.write(
    "INSERT INTO teams(id,name,revision,data,members,history) VALUES('t','测试组',7,?,?,'[]')",
    JSON.stringify(seed),
    JSON.stringify([manager, editor, viewer]),
  );
  db.close();
  async function call(args = {}, user = editor) {
    const sqlite = connect(file);
    try {
      const store = hosted
        ? d1Store({
            prepare: (sql) => ({
              bind: (...a) => ({
                first: () => sqlite.one(sql, ...a),
                all: async () => ({ results: await sqlite.all(sql, ...a) }),
                run: async () => ({
                  meta: { changes: await sqlite.write(sql, ...a) },
                }),
              }),
            }),
          })
        : sqlite;
      const r = await handle(
        store,
        user,
        { op: "read", group: "t", ...args },
        "",
      );
      return { status: r.status, ...(await r.json()) };
    } finally {
      sqlite.close();
    }
  }
  const placed = structuredClone(initial);
  placed.projects[0].studio = structuredClone(layout);
  const save = (data = placed, revision = 7, options = {}, user) =>
    call(
      { ...features, op: "save", revision, data, studio: true, ...options },
      user,
    );
  return { initial, placed, save, call };
}

for (const hosted of [false, true]) {
  test(
    (hosted ? "D1" : "独立版") +
      " 组内改工作量检查权限、版本和数值，保留其余成员",
    async (t) => {
      const { call, save, placed } = await setup(t, hosted);
      assert.equal((await save()).status, 200);
      const updated = structuredClone(placed);
      const a = updated.projects[0].features[0].tasks[0];
      a.days = 1.25;
      assert.equal((await save(updated, 8, {}, viewer)).status, 403);
      assert.equal((await save(updated, 7)).status, 409);
      for (const invalid of [0, -1, 0.001, 3000.01, null, "2"]) {
        a.days = invalid;
        assert.equal((await save(updated, 8)).status, 400, String(invalid));
      }
      assert.deepEqual((await call()).data, placed);
      a.days = 1.25;
      const result = await save(updated, 8);
      assert.equal(result.status, 200, result.error);
      assert.equal(result.revision, 9);
      assert.deepEqual((await call()).data, updated);
    },
  );

  test(
    (hosted ? "D1" : "独立版") +
      " 旧计划按需扩展，重启、快照与撤销保留编号和授权",
    async (t) => {
      const { call, initial, save, placed } = await setup(t, hosted);
      assert.deepEqual((await call()).data, initial);
      const result = await save();
      assert.equal(result.status, 200, result.error);
      assert.equal(result.studio, true);
      assert.deepEqual(result.data, placed);
      assert.equal((await save(initial, 8, { studio: undefined })).status, 409);
      assert.equal(
        (
          await call({
            op: "batch",
            ...features,
            revision: 8,
            ops: [{ op: "remove", path: ["projects", "p", "studio"] }],
          })
        ).status,
        409,
      );
      for (let i = 0; i < 2; i++) {
        const current = await call();
        assert.deepEqual(current.me, editor);
        assert.deepEqual(current.data, placed);
        assert.equal(current.revision, 8);
      }
      const undo = await save(initial, 8);
      assert.equal(undo.status, 200, undo.error);
      assert.deepEqual(undo.data, initial);
      assert.deepEqual(
        (await call({ op: "version", revision: 8 })).data,
        placed,
      );
    },
  );
}

test("沉浸排期检查权限、组版本和不合法的布局，失败不改动旧计划", async (t) => {
  const { save, call, placed, initial } = await setup(t);
  assert.equal((await save(placed, 7, {}, viewer)).status, 403);
  assert.equal((await save(placed, 6)).status, 409);
  assert.equal((await save(placed, 7, { studio: false })).status, 400);
  for (const mutate of [
    (s) => s.order.reverse(),
    (s) => s.order.push("a"),
    (s) => s.order.pop(),
    (s) => s.batches.push(["x"]),
    (s) => s.batches.push(["b"]),
    (s) => s.batches.push(["c"]),
    (s) => s.batches.push([]),
    (s) => {
      s.fixed[0].rate = 0.9;
    },
    (s) => {
      s.fixed[0].to = "2027-01-01";
    },
    (s) => {
      s.version = 999;
    },
    (_, p) => {
      p.features[0].tasks[1].owner = "v";
    },
    (s) => {
      s.fixed = [];
      s.batches = [["a", "c"]];
    },
  ]) {
    const next = structuredClone(placed);
    const project = next.projects[0];
    mutate(project.studio, project);
    const reply = await save(next);
    assert.equal(reply.status, 400, String(mutate));
  }
  const after = await call();
  assert.equal(after.revision, 7);
  assert.deepEqual(after.data, initial);
});

test("普通编辑同步维护已保存的批次，删除、改派和改期不留孤立引用", async (t) => {
  const { save, call, placed } = await setup(t);
  assert.equal((await save()).status, 200);
  const project = placed.projects[0];
  project.features[0].tasks[1].owner = "v";
  project.rootTasks[0].start = "2027-01-05";
  const changed = await save(placed, 8);
  assert.equal(changed.status, 200, changed.error);
  const { studio } = changed.data.projects[0];
  assert.deepEqual(studio.fixed, []);
  assert.deepEqual(studio.batches, []);
  assert.deepEqual(studio.order, layout.order);
  assert.equal(changed.data.projects[0].features[0].tasks[1].owner, "v");
  const deleted = await call({
    ...features,
    op: "batch",
    revision: 9,
    ops: [
      {
        op: "remove",
        path: ["projects", "p", "features", "module", "tasks", "b"],
      },
    ],
  });
  assert.equal(deleted.status, 200, deleted.error);
  const remaining = (await call()).data.projects[0].studio;
  assert.deepEqual(remaining.order, ["a", "c"]);
  assert.deepEqual(remaining.batches, []);
});

test("改日历时固定投入按区间自动重算，无工作日时回滚，修复后可重试", async (t) => {
  const { save, placed, call } = await setup(t);
  assert.equal((await save()).status, 200);
  placed.calendar["2027-01-09"] = true;
  const adjusted = await save(placed, 8, {}, manager);
  assert.equal(adjusted.status, 200, adjusted.error);
  assert.equal(adjusted.data.projects[0].rootTasks[0].days, 0.6);
  assert.deepEqual(adjusted.data.projects[0].studio, layout);
  const next = structuredClone(adjusted.data);
  for (let i = 4; i <= 9; i++) next.calendar["2027-01-0" + i] = false;
  const rejected = await save(next, 9, {}, manager);
  assert.equal(rejected.status, 400);
  assert.match(rejected.error, /工作日/);
  assert.deepEqual((await call()).data, adjusted.data);
  next.calendar["2027-01-09"] = true;
  const ok = await save(next, 9, {}, manager);
  assert.equal(ok.status, 200, ok.error);
  assert.equal(ok.data.projects[0].rootTasks[0].days, 0.1);
});

test("特性树新增唯一继承项、改日历、合并回叶子均保留原优先级、固定区间和批次", async (t) => {
  const { placed, save, call } = await setup(t);
  const original = placed.projects[0].studio;
  original.order = ["c", "a", "b"];
  const saved = await save();
  assert.equal(saved.status, 200, saved.error);
  const draft = structuredClone(saved.data);
  const project = draft.projects[0];
  const fixed = splitNode(project, "c", "track");
  delete fixed.owner;
  fixed.tasks[0].name = "认证跟踪";
  splitNode(project, "b", "dev");
  // The browser and a task editor submitting the unmodified old layout
  // should independently reach exactly the same persisted plan.
  const preview = structuredClone(draft);
  reconcileStudio(saved.data, preview);
  const expected = {
    order: ["track", "a", "dev"],
    batches: [["a", "dev"]],
    fixed: [{ ...original.fixed[0], id: "track" }],
  };
  assert.deepEqual(preview.projects[0].studio, expected);
  assert.deepEqual(saved.data, placed);
  const inherited = await save(draft, 8);
  assert.equal(inherited.status, 200, inherited.error);
  assert.deepEqual(inherited.data, preview);
  const adjusted = structuredClone(inherited.data);
  adjusted.calendar["2027-01-09"] = true;
  const updated = await save(adjusted, 9, {}, manager);
  assert.equal(updated.status, 200, updated.error);
  const merged = structuredClone(updated.data);
  const p = merged.projects[0];
  assert.equal(p.features.find((f) => f.id === "c").tasks[0].days, 0.6);
  assert.deepEqual(p.studio, expected);
  makeLeaf(p, "c", 1);
  makeLeaf(p, "b", 1);
  reconcileStudio(updated.data, merged);
  assert.deepEqual(p.studio, original);
  const result = await save(merged, 10);
  assert.equal(result.status, 200, result.error);
  assert.deepEqual((await call()).data.projects[0].studio, original);
});

test("同次继承和调休日历按新编号重算固定投入，移入的旧任务不冒领", async (t) => {
  const { save, placed } = await setup(t);
  assert.equal((await save()).status, 200);
  const draft = structuredClone(placed);
  const p = draft.projects[0];
  splitNode(p, "c", "track");
  moveNode(p, "b", "c");
  draft.calendar["2027-01-09"] = true;
  const result = await save(draft, 8, {}, manager);
  assert.equal(result.status, 200, result.error);
  const project = result.data.projects[0];
  assert.deepEqual(project.studio.fixed, [{ ...layout.fixed[0], id: "track" }]);
  assert.deepEqual(project.studio.batches, [["a", "b"]]);
  const branch = project.features.find((f) => f.id === "c");
  assert.equal(branch.tasks.find((task) => task.id === "track").days, 0.6);
});

test("真实拆分人日或更改原工作时，子项不自动继承批次或固定投入", async (t) => {
  const { placed } = await setup(t);
  for (const split of [true, false]) {
    const draft = structuredClone(placed);
    const p = draft.projects[0];
    for (const id of ["c", "a"]) {
      if (split) splitEffort(p, id, [id + "1", id + "2"], 0.2, {});
      else splitNode(p, id, id + "1").tasks[0].owner = "v";
    }
    reconcileStudio(placed, draft);
    assert.deepEqual(p.studio.batches, []);
    assert.deepEqual(
      p.studio.order.slice().sort(),
      split ? ["a1", "a2", "b", "c1", "c2"] : ["a1", "b", "c1"],
    );
    assert.deepEqual(p.studio.fixed, []);
    assert.ok(!p.studio.order.includes("a") && !p.studio.order.includes("c"));
  }
});

test("旧客户端批修改整项目时忽略对象字段顺序，仍禁止改写沉浸排期", async (t) => {
  const { order, batches, fixed } = layout;
  const { id, from, to, rate } = fixed[0];
  for (const [name, studio, status] of [
    ["保持字段顺序", layout, 200],
    ["调换布局字段顺序", { fixed, batches, order }, 200],
    [
      "调换固定投入字段顺序",
      { order, batches, fixed: [{ rate, to, from, id }] },
      200,
    ],
    ["调整优先级", { ...layout, order: ["c", "a", "b"] }, 409],
    ["解散分组", { ...layout, batches: [] }, 409],
    [
      "缩短固定区间至周六",
      { ...layout, fixed: [{ id, from, to: "2027-01-09", rate }] },
      409,
    ],
    ["遗漏整个布局", undefined, 409],
  ]) {
    await t.test(name, async (t) => {
      const db = connect(":memory:");
      t.after(() => db.close());
      const seed = legacy();
      seed.projects[0].studio = structuredClone(layout);
      await db.write(
        "INSERT INTO teams(id,name,revision,data,members,history) VALUES('t','测试组',7,?,?,'[]')",
        JSON.stringify(seed),
        JSON.stringify([manager, editor]),
      );
      const value = { ...seed.projects[0], name: "项目改名", studio };
      if (!studio) delete value.studio;
      const request = {
        ...features,
        group: "t",
        revision: 7,
        ops: [{ op: "set", path: ["projects", "p"], value }],
      };
      const call = (op) =>
        handle(db, editor, { ...structuredClone(request), op }, "");
      const read = async () =>
        (await handle(db, editor, { op: "read", group: "t" }, "")).json();
      const preview = await call("preview");
      const before = await read();
      assert.equal(before.revision, 7);
      assert.deepEqual(before.data, seed);
      const saved = await call("batch");
      assert.deepEqual([preview.status, saved.status], [status, status]);
      if (status === 409)
        for (const result of [preview, saved])
          assert.match((await result.json()).error, /批修改不能覆盖沉浸排期/);
      const after = await read();
      assert.equal(after.revision, status === 200 ? 8 : 7);
      if (status === 200) seed.projects[0].name = value.name;
      assert.deepEqual(after.data, seed);
    });
  }
});

test("未来版本的布局不能被旧格式保存覆盖", async (t) => {
  const seed = legacy();
  seed.projects[0].studio = { ...layout, future: true };
  const { save, initial } = await setup(t, false, seed);
  const reply = await save(initial, 7, {}, manager);
  assert.equal(reply.status, 409);
  assert.match(reply.error, /计划格式/);
});

test("支持预演、批量设置和解除项目布局，三类失败均不写入", async (t) => {
  const { initial, placed, call } = await setup(t);
  const path = ["projects", "p", "studio"];
  const request = {
    ...features,
    studio: true,
    op: "batch",
    revision: 7,
    ops: [{ op: "set", path, value: layout }],
  };
  assert.equal((await call({ ...request, op: "preview" })).status, 200);
  assert.equal((await call(request, viewer)).status, 403);
  assert.equal((await call({ ...request, revision: 5 })).status, 409);
  assert.equal((await call({ ...request, studio: false })).status, 400);
  const invalid = structuredClone(request);
  invalid.ops[0].value.order.push("a");
  assert.equal((await call(invalid)).status, 400);
  assert.deepEqual((await call()).data, initial);
  const saved = await call(request);
  assert.equal(saved.status, 200, saved.error);
  assert.deepEqual((await call()).data, placed);
  const undo = await call({
    ...request,
    revision: 8,
    ops: [{ op: "remove", path }],
  });
  assert.equal(undo.status, 200, undo.error);
  assert.deepEqual((await call()).data, initial);
});

test("调整日历仍受锁定和冻结保护，不能借固定投入重算绕过", async (t) => {
  for (const lock of [true, false]) {
    const { save, placed, call } = await setup(t);
    if (lock) placed.projects[0].rootTasks[0].locked = true;
    else placed.projects[0].freezeUntil = "2027-01-10";
    assert.equal((await save()).status, 200);
    const changed = structuredClone(placed);
    changed.calendar["2027-01-09"] = true;
    const reply = await save(changed, 8, {}, manager);
    assert.equal(reply.status, 400, reply.error);
    assert.match(reply.error, lock ? /锁定/ : /冻结/);
    assert.deepEqual((await call()).data, placed);
  }
});

test("固定投入仍占用人力，协调试排和服务端发布均不得改动它的投入", async (t) => {
  const { save, placed, call } = await setup(t);
  assert.equal((await save()).status, 200);
  const model = analyze(placed);
  const result = trial(placed, model, "u", ["c"], "2027-01-01");
  assert.match(result.error, /固定投入/);
  assert.equal(result.changes.size, 0);
  const data = structuredClone(placed);
  data.projects[0].rootTasks[0].profile = [0, 0.2];
  for (const op of ["preview", "publish"]) {
    const reply = await call({
      ...features,
      op,
      revision: 8,
      studio: true,
      data,
      reason: "协调排期",
    });
    assert.equal(reply.status, 400, reply.error);
    assert.match(reply.error, /固定投入/);
  }
  assert.deepEqual((await call()).data, placed);
});

test("联动顺延遇到固定投入给出明确受阻原因，保留原日期", () => {
  const before = legacy();
  const p = before.projects[0];
  p.studio = structuredClone(layout);
  p.features[0].tasks[0].start = "2027-01-01";
  p.features[0].tasks[1].start = "2027-01-04";
  p.rootTasks[0].predecessors = [{ id: "a", type: "FS", lag: 0 }];
  const after = structuredClone(before);
  after.projects[0].features[0].tasks[0].start = "2027-01-04";
  const today = "2027-01-01";
  for (const avoid of [false, true])
    for (const impact of [
      previewCascade(before, p, {
        root: "a",
        delay: 1,
        today,
        avoid,
        edit: true,
      }),
      reviewCascade(before, after, today, avoid),
    ]) {
      assert.ok(impact.changes.has("b"));
      assert.ok(!impact.changes.has("c"));
      assert.match(impact.rows.get("c").blocked, /固定投入/);
      assert.equal(impact.rows.get("c").start, "2027-01-04");
    }
});

for (const hosted of [false, true]) {
  test(
    (hosted ? "D1" : "独立版") +
      " 沉浸排期仅接受当日核对结果，跨日、畸形、越权和过期提交不产生新版本",
    async (t) => {
      const { save, call, initial, placed } = await setup(t, hosted);
      const studioDay = today();
      assert.equal((await save(placed, 7, { studioDay }, viewer)).status, 403);
      assert.equal((await save(placed, 6, { studioDay })).status, 409);
      for (const invalid of [null, 123, "2027-02-31", ""]) {
        assert.equal(
          (await save(placed, 7, { studioDay: invalid })).status,
          400,
        );
      }
      const late = await save(placed, 7, {
        studioDay: studioDay === "2000-01-01" ? "2000-01-02" : "2000-01-01",
      });
      assert.equal(late.status, 409);
      assert.match(late.error, /日期已更新/);
      const current = await call();
      assert.equal(current.revision, 7);
      assert.deepEqual(current.data, initial);
      assert.equal((await save(placed, 7, { studioDay })).status, 200);
      assert.equal((await save(initial, 8)).status, 200);
    },
  );
}
