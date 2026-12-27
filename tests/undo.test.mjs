import test from "node:test";
import assert from "node:assert/strict";
import { connect } from "../portable/sqlite.mjs";
import { handle } from "../src/server/service.ts";

async function fixture(t) {
  const db = connect();
  t.after(() => db.close());
  const owner = { id: "owner", name: "管理员" };
  const editor = { id: "editor", name: "项目编辑" };
  const manager = { id: "manager", name: "组管理" };
  let session = "";
  const call = async (op, args = {}, user = owner) => {
    const r = await handle(
      db,
      user,
      { op, ...args },
      user === owner ? session : "",
    );
    if (op === "unlock")
      session = r.headers.get("set-cookie").split(";")[0].slice(3);
    return { status: r.status, ...(await r.json()) };
  };
  await call("read");
  await call("unlock", { password: crypto.randomUUID() });
  await call("join", {}, editor);
  const joined = await call("join", {}, manager);
  const granted = await call("grant", {
    revision: joined.revision,
    id: manager.id,
    manager: true,
    projects: [],
  });
  const before = await call("grant", {
    revision: granted.revision,
    id: editor.id,
    projects: ["alpha", "beta"],
    manager: false,
  });
  const data = structuredClone(before.data);
  data.projects = data.projects.filter((p) => p.id !== "alpha");
  const deleted = await call(
    "save",
    { data, revision: before.revision },
    manager,
  );
  assert.equal(deleted.status, 200);
  assert.equal(deleted.projectUndo, true);
  const undo = {
    data: before.data,
    revision: deleted.revision,
    restoreDeleted: true,
  };
  return { db, call, before, deleted, undo, editor, manager };
}

test("组管理者立即撤销删除，计划与原有授权一起恢复，不披露权限快照", async (t) => {
  const { call, before, deleted, undo, manager, editor } = await fixture(t);
  assert.deepEqual((await call("read", {}, editor)).me.projects, ["beta"]);
  assert.deepEqual(Object.keys(deleted.history[0]).sort(), [
    "action",
    "at",
    "by",
  ]);
  const restored = await call("save", undo, manager);
  assert.equal(restored.status, 200);
  assert.deepEqual(restored.data, before.data);
  assert.deepEqual((await call("read")).members, before.members);
  assert.equal((await call("save", undo, manager)).status, 409);
});

test("撤销只接受原操作者、原版本和完整原计划，失败不写入", async (t) => {
  const { call, deleted, undo, manager, editor } = await fixture(t);
  assert.equal((await call("save", undo, editor)).status, 403);
  assert.equal((await call("save", undo)).status, 403);
  assert.equal(
    (await call("save", { ...undo, restoreDeleted: "true" }, manager)).status,
    400,
  );
  const data = structuredClone(undo.data);
  data.projects[0].name += "改名";
  assert.equal((await call("save", { ...undo, data }, manager)).status, 400);
  assert.equal((await call("read")).revision, deleted.revision);
  const changed = await call("grant", {
    id: editor.id,
    manager: false,
    projects: [],
    revision: deleted.revision,
  });
  assert.equal((await call("save", undo, manager)).status, 409);
  assert.equal(
    (await call("save", { ...undo, revision: changed.revision }, manager))
      .status,
    409,
  );
  assert.deepEqual((await call("read", {}, editor)).me.projects, []);
});

test("同编号重建、伪造撤销文案均不会继承已清理的授权", async (t) => {
  const { call, undo, manager, editor } = await fixture(t);
  const saved = await call(
    "save",
    {
      revision: undo.revision,
      data: undo.data,
      action: "撤销上次修改",
    },
    manager,
  );
  assert.equal(saved.status, 200);
  assert.deepEqual((await call("read", {}, editor)).me.projects, ["beta"]);
});

test("共享库中旧版服务直接读取的公开历史也不含成员授权或撤销详情", async (t) => {
  const { db, call, editor } = await fixture(t);
  const { history } = await db.one("SELECT history FROM teams WHERE id='demo'");
  const read = await call("read", {}, editor);
  assert.deepEqual(JSON.parse(history), read.history);
  assert.deepEqual(Object.keys(read.me).sort(), [
    "id",
    "manager",
    "name",
    "projects",
  ]);
});
