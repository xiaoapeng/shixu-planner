import test from "node:test";
import assert from "node:assert/strict";
import { connect } from "../portable/sqlite.mjs";
import { handle } from "../src/server/service.ts";
import { today } from "../src/runtime.ts";

const owner = { id: "owner", name: "组长" };
const engineer = { id: "member-1", name: "同名" };
const editor = { id: "member-2", name: "同名" };
const binding = { person: "p2", account: engineer.id };
const feedback = {
  task: "at1",
  status: "blocked",
  note: "等待接口",
  remaining: 1.35,
};
const acceptance = { task: "at1", actual: today() };
const flags = {
  planning: true,
  dependencyTree: true,
  resources: true,
  featureTree: true,
};

async function fixture(t) {
  const db = connect();
  t.after(() => db.close());
  let cookie = "";
  let revision;
  async function call(user, op, body = {}, status = 200, pat = "") {
    const response = await handle(
      db,
      user,
      { op, group: "demo", revision, ...body },
      user === owner ? cookie : "",
      pat,
      true,
    );
    const value = await response.json();
    assert.equal(
      response.status,
      status,
      op + ": " + (value.error || response.status),
    );
    if (value.revision !== undefined) revision = value.revision;
    if (op === "unlock")
      cookie = response.headers.get("set-cookie").split(";")[0].slice(3);
    return value;
  }
  await call(owner, "read");
  await call(engineer, "join");
  await call(editor, "join");
  await call(owner, "unlock", { password: crypto.randomUUID() });
  const initial = await call(owner, "grant", {
    id: editor.id,
    projects: ["alpha"],
  });
  return { db, call, initial };
}

test("绑定仅组管可写，双向唯一，不能跨组或凭同名认领，重绑先解除", async (t) => {
  const { call, initial } = await fixture(t);
  await call(editor, "bind", binding, 403);
  await call(owner, "bind", { ...binding, revision: 1 }, 409);
  await call(owner, "bind", { ...binding, viewer: engineer.id }, 409);
  for (const input of [
    { account: "other" },
    { person: "other" },
    { account: null },
    { account: 1 },
    { person: "" },
    { group: undefined },
    { manager: true },
  ])
    await call(owner, "bind", { ...binding, ...input }, 400);
  const bound = await call(owner, "bind", binding);
  assert.equal(bound.revision, initial.revision + 1);
  assert.deepEqual(bound.members, initial.members);
  assert.deepEqual(bound.work.accounts, [
    owner,
    { ...engineer, person: "p2" },
    editor,
  ]);
  assert.deepEqual((await call(engineer, "read")).work, {
    person: "p2",
    progress: [],
  });
  assert.deepEqual((await call(editor, "read")).work, { progress: [] });
  await call(owner, "bind", { ...binding, account: owner.id }, 400);
  await call(owner, "bind", { ...binding, person: "p3" }, 400);
  await call(engineer, "save", { data: initial.data }, 403);
  await call(engineer, "progress", feedback);
  await call(owner, "bind", { ...binding, account: "" });
  await call(owner, "bind", { ...binding, account: editor.id });
  await call(engineer, "progress", feedback, 403);
  assert.deepEqual((await call(editor, "read")).work, {
    person: "p2",
    progress: [],
  });
});

test("只读成员可反馈本人任务，项目编辑仅见授权项目，组管也不能代填，PAT 不暴露私有信息", async (t) => {
  const { call, initial } = await fixture(t);
  await call(engineer, "progress", feedback, 403);
  await call(owner, "bind", binding);
  await call(owner, "progress", feedback, 403);
  await call(editor, "progress", feedback, 403);
  await call(engineer, "progress", { ...feedback, revision: 1 }, 409);
  await call(engineer, "progress", { ...feedback, viewer: owner.id }, 409);
  await call(engineer, "progress", { ...feedback, task: "at0" }, 403);
  for (const input of [
    { status: "done" },
    { status: null },
    { task: "a" },
    { task: "" },
    { status: "review", remaining: 0.01 },
    { note: " " },
    { note: "字".repeat(501) },
    { note: 1 },
    ...["2", null, -1, 3001, 1.001].map((remaining) => ({ remaining })),
    { account: owner.id },
    { person: "p0" },
    { actual: today() },
    { data: initial.data },
    { at: 1 },
    { status: "idle" },
  ])
    await call(engineer, "progress", { ...feedback, ...input }, 400);
  const first = await call(engineer, "progress", feedback);
  const [{ at }] = first.work.progress;
  assert.ok(Number.isSafeInteger(at));
  assert.deepEqual(first.work.progress, [{ ...feedback, at }]);
  const second = await call(engineer, "progress", {
    task: "et0",
    status: "active",
    remaining: 0,
  });
  assert.equal(second.work.progress.length, 2);
  assert.deepEqual(second.history, initial.history);
  assert.deepEqual(second.data, initial.data);
  assert.deepEqual(
    (await call(editor, "read")).work.progress,
    first.work.progress,
  );
  assert.deepEqual(
    (await call(owner, "read")).work.progress,
    second.work.progress,
  );
  const { key } = await call(owner, "mint", {
    scope: "admin",
    name: "隔离",
    days: 1,
  });
  const pat = await call(null, "read", {}, 200, key);
  assert.equal(pat.work, undefined);
  assert.deepEqual(pat.history, initial.history);
  assert.deepEqual(pat.members, initial.members);
  for (const op of ["bind", "progress", "accept"])
    await call(null, op, {}, 403, key);
  await call(owner, "grant", { id: editor.id, projects: [] });
  assert.deepEqual((await call(editor, "read")).work.progress, []);
  await call(editor, "progress", { task: "at1", status: "idle" }, 403);
  const cleared = await call(engineer, "progress", {
    task: "at1",
    status: "idle",
  });
  assert.deepEqual(
    cleared.work.progress.map((p) => p.task),
    ["et0"],
  );
  assert.equal((await call(owner, "versions")).versions.length, 1);
});

test("申请与验收按版本提交，验收须有项目编辑权，日期校验与正式保存一致，只建一次快照", async (t) => {
  const { call, initial } = await fixture(t);
  await call(owner, "bind", binding);
  await call(engineer, "progress", feedback);
  await call(editor, "accept", acceptance, 400);
  const review = await call(engineer, "progress", {
    task: "at1",
    status: "review",
  });
  await call(engineer, "accept", acceptance, 403);
  await call(engineer, "progress", { task: "et0", status: "review" });
  await call(editor, "accept", { ...acceptance, task: "et0" }, 403);
  await call(
    editor,
    "accept",
    { ...acceptance, revision: review.revision },
    409,
  );
  await call(editor, "accept", { ...acceptance, viewer: owner.id }, 409);
  for (const input of [
    { actual: "2026-02-30" },
    { actual: "2099-12-31" },
    { actual: null },
    { data: initial.data },
    { status: "review" },
    { task: "a" },
  ])
    await call(editor, "accept", { ...acceptance, ...input }, 400);
  const saved = await call(editor, "accept", acceptance);
  const expected = structuredClone(initial.data);
  expected.projects[0].features[0].tasks[1].actual = acceptance.actual;
  assert.deepEqual(saved.data, expected);
  assert.deepEqual(saved.work.progress, []);
  assert.deepEqual(
    (await call(engineer, "read")).work.progress.map((p) => p.task),
    ["et0"],
  );
  const { versions } = await call(owner, "versions");
  assert.deepEqual(
    versions.map((x) => x.revision),
    [saved.revision, 1],
  );
  assert.deepEqual(
    (await call(owner, "version", { revision: saved.revision })).data,
    expected,
  );
  await call(engineer, "progress", feedback, 400);
  await call(owner, "accept", acceptance, 400);
  await call(owner, "accept", { ...acceptance, task: "et0" });
});

test("普通保存与批量改派后不会恢复旧反馈，移除成员再入组不继承绑定", async (t) => {
  const { call, initial } = await fixture(t);
  const { data } = initial;
  await call(owner, "bind", binding);
  await call(engineer, "progress", feedback);
  await call(owner, "save", { data: { ...data, work: {} } }, 400);
  const old = await call(owner, "save", {
    data,
    work: { person: "p2", progress: [] },
  });
  assert.equal(old.work.progress.length, 1);
  assert.equal(old.work.person, undefined);
  const path = ["projects", "alpha", "features", "a", "tasks", "at1", "owner"];
  await call(editor, "batch", { ops: [{ op: "set", path, value: "p0" }] });
  const restored = await call(owner, "save", { data });
  assert.deepEqual(restored.work.progress, []);
  await call(engineer, "progress", feedback);
  await call(owner, "grant", { id: engineer.id, remove: true });
  await call(engineer, "read", {}, 403);
  const joined = await call(engineer, "join");
  assert.deepEqual(joined.work, { progress: [] });
  await call(engineer, "progress", feedback, 403);
});

test("执行项转换、删除重建、实际完成与人员删除均清理对应记录，事件和待估算不填剩余", async (t) => {
  const { call, initial } = await fixture(t);
  const { data } = initial;
  await call(owner, "bind", binding);
  for (const kind of ["summary", "completed", "removed", "person"]) {
    await call(engineer, "progress", feedback);
    const next = structuredClone(data);
    const project = next.projects[0];
    if (kind === "completed") project.features[0].tasks[1].actual = today();
    if (kind === "removed") project.features[0].tasks.splice(1, 1);
    if (kind === "summary") {
      project.features[0].tasks.splice(1, 1);
      const summary = { id: "at1", name: "新汇总", color: 0, tasks: [] };
      project.features.push(summary);
      // A malformed conversion must neither retire the ID nor discard feedback.
      await call(owner, "save", { data: next, ...flags }, 409);
      assert.equal((await call(engineer, "read")).work.progress.length, 1);
      summary.lineage = ["at1"];
    }
    if (kind === "person") {
      next.people.splice(2, 1);
      for (const p of next.projects)
        for (const f of p.features)
          for (const task of f.tasks)
            if (task.owner === "p2") task.owner = "p0";
    }
    await call(owner, "save", { data: next, ...flags });
    await call(owner, "save", { data, ...flags });
    const view = await call(engineer, "read");
    assert.deepEqual(view.work.progress, []);
    if (kind === "person") assert.equal(view.work.person, undefined);
  }
  await call(owner, "bind", binding);
  const task = data.projects[0].features[0].tasks[1];
  Object.assign(task, { start: "", mode: "unknown", days: 0 });
  await call(owner, "save", { data, ...flags });
  await call(engineer, "progress", feedback, 400);
  await call(engineer, "progress", { task: "at1", status: "review" }, 400);
  Object.assign(task, { mode: "event", start: today() });
  await call(owner, "save", { data, ...flags });
  await call(engineer, "progress", feedback, 400);
  await call(engineer, "progress", { task: "at1", status: "review" });
  await call(owner, "accept", acceptance);
});

test("反馈和计划并发提交只有一次成功，未知执行数据格式禁止覆盖", async (t) => {
  const { call, db, initial } = await fixture(t);
  const { revision } = await call(owner, "bind", binding);
  const race = await Promise.all([
    handle(
      db,
      engineer,
      { op: "progress", group: "demo", revision, ...feedback },
      "",
    ),
    handle(
      db,
      owner,
      { op: "save", group: "demo", revision, data: initial.data },
      "",
    ),
  ]);
  assert.deepEqual(race.map((r) => r.status).sort(), [200, 409]);
  await call(owner, "read");
  const future = JSON.stringify({ version: 999 });
  await db.write("UPDATE teams SET work=? WHERE id='demo'", future);
  await call(owner, "save", { data: initial.data }, 409);
  await call(owner, "bind", binding, 409);
  assert.equal(
    (await db.one("SELECT work FROM teams WHERE id='demo'")).work,
    future,
  );
});

test("项目删除立即撤销时仅恢复计划与编辑授权，不还原旧反馈", async (t) => {
  const { call, initial } = await fixture(t);
  await call(owner, "bind", binding);
  await call(engineer, "progress", feedback);
  await call(engineer, "progress", { task: "et0", status: "active" });
  const data = structuredClone(initial.data);
  data.projects.shift();
  const deleted = await call(owner, "save", { data });
  assert.deepEqual(
    deleted.work.progress.map((p) => p.task),
    ["et0"],
  );
  assert.deepEqual((await call(editor, "read")).me.projects, []);
  const restored = await call(owner, "save", {
    data: initial.data,
    restoreDeleted: true,
  });
  assert.deepEqual(restored.members, initial.members);
  assert.deepEqual(restored.work, deleted.work);
  assert.deepEqual((await call(editor, "read")).work.progress, []);
});

test("绑定跨组互不影响，根执行项可反馈，失去编辑授权立即无法验收", async (t) => {
  const { call, initial } = await fixture(t);
  const { id: group } = await call(owner, "create", { name: "第二组" });
  await call(engineer, "join", { group });
  await call(owner, "save", { group, data: initial.data });
  await call(owner, "bind", { group, person: "p0", account: engineer.id });
  await call(engineer, "progress", {
    group,
    task: "at0",
    status: "active",
    remaining: 3000,
  });
  assert.deepEqual((await call(engineer, "read")).work, { progress: [] });
  await call(owner, "bind", binding);
  const data = structuredClone(initial.data);
  data.projects[0].rootTasks = data.projects[0].features[0].tasks.splice(1, 1);
  await call(owner, "save", { data, ...flags });
  await call(engineer, "progress", {
    task: "at1",
    status: "review",
    remaining: 0,
  });
  await call(owner, "grant", { id: editor.id, projects: [] });
  await call(editor, "accept", acceptance, 403);
  const accepted = await call(owner, "accept", acceptance);
  assert.equal(
    accepted.data.projects[0].rootTasks[0].actual,
    acceptance.actual,
  );
  const other = await call(engineer, "read", { group });
  assert.equal(other.work.person, "p0");
  assert.equal(other.work.progress[0].remaining, 3000);
});

test("整组恢复遇到相同编号不沿用绑定和验收申请，且须网页组管理者明确执行", async (t) => {
  const { call, initial } = await fixture(t);
  await call(owner, "bind", binding);
  await call(engineer, "progress", { task: "at1", status: "review" });
  const data = structuredClone(initial.data);
  data.people.find((p) => p.id === "p2").name = "新成员";
  data.projects[0].features[0].tasks[1].name = "另一个组的任务";
  const input = { ...flags, data, restorePlan: true };
  await call(editor, "save", input, 403);
  await call(owner, "save", { ...input, revision: 1 }, 409);
  await call(owner, "save", { ...input, restorePlan: "true" }, 400);
  await call(owner, "save", { ...flags, data, action: "恢复组数据" }, 409);
  const saved = await call(owner, "save", input);
  assert.equal(
    saved.work.accounts.some((a) => a.person),
    false,
  );
  assert.deepEqual(saved.work.progress, []);
  assert.deepEqual((await call(engineer, "read")).work, { progress: [] });
  await call(engineer, "progress", feedback, 403);
  await call(owner, "accept", acceptance, 400);
});
