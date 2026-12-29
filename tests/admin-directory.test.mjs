import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { connect } from "../portable/sqlite.mjs";
import { handle } from "../src/server/service.ts";
import { authenticate, memberIdentity } from "../src/server/accounts.mjs";
import { phoneRequest } from "../portable/mobile.mjs";
import { owner } from "../portable/factory.mjs";
import { passwordRequest } from "../portable/passwords.mjs";

test("目录简短回执与过期计划跳过台账读取，旧客户端仍能取得全量结果", async (t) => {
  const { db, request, rename, add } = await setup(t);
  let reads = 0;
  const probe = {
    ...db,
    all(sql, ...args) {
      if (/work_events/.test(sql)) reads++;
      return db.all(sql, ...args);
    },
  };
  assert.equal(
    (await request("save", { group: "demo", revision: 0 }, probe)).status,
    409,
  );
  assert.equal(reads, 0);
  assert.equal(
    (await request("renameGroup", { ...rename, receipt: "yes" }, probe)).status,
    400,
  );
  assert.deepEqual(
    await request("renameGroup", { ...rename, receipt: true }, probe),
    { status: 200, id: "demo", revision: 2 },
  );
  assert.equal(reads, 0);
  assert.deepEqual(
    await request("addMember", { ...add, receipt: true, revision: 2 }, probe),
    { status: 200, id: "demo", revision: 3 },
  );
  assert.equal(reads, 0);
  const legacy = await request(
    "renameGroup",
    { ...rename, name: "历史兼容", revision: 3 },
    probe,
  );
  assert.equal(legacy.status, 200);
  assert.ok(legacy.data && legacy.work);
});

async function setup(t) {
  const db = connect();
  t.after(() => db.close());
  const password = randomUUID();
  await handle(db, owner, { op: "read" }, "", "", true);
  const login = await handle(
    db,
    owner,
    { op: "unlock", password },
    "",
    "",
    true,
  );
  const token = login.headers.get("set-cookie").split(";")[0].slice(3);
  const request = async (op, fields = {}, store = db) => {
    const r = await handle(
      store,
      owner,
      {
        op,
        secure: true,
        workSummary: true,
        dependencyTree: true,
        resources: true,
        ...fields,
      },
      token,
      "",
      true,
    );
    return { status: r.status, ...(await r.json()) };
  };
  const { id: group } = await request("create", { name: "接口组" });
  const { code } = await request("invite", { group, revision: 1 });
  const { key } = await authenticate(db, {
    mode: "register",
    name: "已注册账号",
    password: randomUUID(),
    code,
  });
  const user = await memberIdentity(db, key);
  const add = {
    id: user.id,
    group: "demo",
    revision: 1,
    manager: false,
    projects: [],
  };
  const rename = { group: "demo", revision: 1, name: "新版工作组" };
  const snapshot = () =>
    db.one(
      "SELECT name,revision,members,history,data,work,(SELECT count(*) FROM plan_versions) AS versions,(SELECT count(*) FROM work_events) AS events,(SELECT count(*) FROM work_heads) AS heads FROM teams WHERE id='demo'",
    );
  return { db, request, token, user, group, add, rename, snapshot, password };
}

test("管理员目录仅提供账号与已加入组的必要字段，无组及待改密账号可以再加入", async (t) => {
  const { db, request, user, group, add, token, password } = await setup(t);
  await db.write(
    "INSERT INTO teams (id,name,revision,data,members,history) VALUES ('private','其它组',1,?,?,'[]')",
    JSON.stringify({ projects: [], people: [], calendar: {} }),
    JSON.stringify([]),
  );
  const initial = await request("adminDirectory");
  assert.equal(initial.status, 200);
  assert.deepEqual(initial.accounts, [{ ...user, pending: false }]);
  assert.deepEqual(
    initial.groups.map((g) => g.id),
    ["demo", group],
  );
  const demo = await request("read");
  assert.deepEqual(initial.groups[0], {
    id: "demo",
    name: demo.name,
    revision: 1,
    members: demo.members,
    projects: demo.data.projects.map(({ id, name }) => ({ id, name })),
  });
  assert.equal(
    (await request("grant", { id: user.id, group, revision: 2, remove: true }))
      .status,
    200,
  );
  const { temporary } = await passwordRequest(
    db,
    { admin: token },
    { mode: "resetPassword", password, id: user.id, version: "initial" },
  );
  const pending = await request("adminDirectory");
  assert.deepEqual(pending.accounts, [{ ...user, pending: true }]);
  assert.ok(
    pending.groups.every((g) => !g.members.some((m) => m.id === user.id)),
  );
  assert.equal((await request("addMember", add)).status, 200);
  const claim = await authenticate(db, {
    mode: "login",
    name: user.name,
    password: temporary,
  });
  assert.equal(await memberIdentity(db, claim.key), null);
});

test("按稳定账号编号直接入组，保留邀请码、计划和台账，旧会话立刻按授权读写，移出后失效", async (t) => {
  const { db, request, user, add, snapshot } = await setup(t);
  const read = () =>
    phoneRequest(db, "member", { op: "read", group: "demo" }, user);
  assert.equal((await read()).status, 403);
  const { inviteVersion } = await request("invite", {
    group: "demo",
    revision: 1,
  });
  const before = await snapshot();
  const saved = await request("addMember", { ...add, projects: ["alpha"] });
  assert.equal(saved.status, 200);
  assert.equal(saved.revision, 2);
  assert.match(saved.history[0].action, /已注册账号/);
  const after = await snapshot();
  for (const key of ["name", "data", "versions", "work", "events", "heads"])
    assert.equal(after[key], before[key]);
  assert.equal(
    (await request("inviteStatus", { group: "demo" })).inviteVersion,
    inviteVersion,
  );
  const state = await (await read()).json();
  assert.deepEqual(state.me, { ...user, manager: false, projects: ["alpha"] });
  assert.equal(state.admin, false);
  const save = (data) =>
    phoneRequest(
      db,
      "member",
      { op: "save", data, group: "demo", revision: 2 },
      user,
    );
  const invalid = structuredClone(state.data);
  invalid.projects[1].name = "未授权项目";
  assert.equal((await save(invalid)).status, 403);
  state.data.projects[0].name = "已授权项目";
  assert.equal((await save(state.data)).status, 200);
  assert.equal(
    (
      await request("grant", {
        id: user.id,
        group: "demo",
        revision: 3,
        remove: true,
      })
    ).status,
    200,
  );
  assert.equal((await read()).status, 403);
  assert.equal(
    (await request("addMember", { ...add, revision: 4, manager: true })).status,
    200,
  );
  const manager = await (await read()).json();
  assert.equal(manager.me.manager, true);
  assert.equal(manager.admin, false);
});

test("管理目录、直接入组、组改名拒绝非站点所有者、托管模式、代调令牌及过期会话", async (t) => {
  const { db, request, user, token, add, rename, snapshot } = await setup(t);
  const before = await snapshot();
  const { key } = await request("mint", {
    name: "管理测试",
    scope: "admin",
    days: 1,
  });
  await db.write(
    "INSERT INTO security VALUES ('session-other',?,?)",
    user.id,
    Date.now() + 60000,
  );
  for (const body of [
    { op: "adminDirectory" },
    { op: "addMember", ...add },
    { op: "renameGroup", ...rename },
  ]) {
    assert.equal((await phoneRequest(db, "member", body, user)).status, 403);
    assert.equal((await handle(db, user, body, "other", "", true)).status, 403);
    assert.equal((await handle(db, owner, body, token, "", false)).status, 403);
    assert.equal((await handle(db, owner, body, "", key, true)).status, 403);
    assert.equal((await handle(db, owner, body, "", "", true)).status, 403);
  }
  await db.write("UPDATE security SET expiry=1 WHERE id=?", "session-" + token);
  for (const [op, args] of [
    ["adminDirectory", {}],
    ["addMember", add],
    ["renameGroup", rename],
  ])
    assert.equal((await request(op, args)).status, 403);
  assert.deepEqual(await snapshot(), before);
});

test("不存在的账号、伪造身份、重复、跨组项目、角色冲突、无效组名与旧版均无副作用", async (t) => {
  const { request, add, rename, snapshot } = await setup(t);
  const before = await snapshot();
  for (const bad of [
    { group: undefined },
    { manager: 1 },
    { manager: true, projects: ["alpha"] },
    { projects: ["missing"] },
    { projects: ["alpha", "alpha"] },
    { projects: null },
    { projects: undefined },
    { manager: undefined },
    { id: owner.id },
    { id: "member-" + randomUUID() },
    { name: "伪造" },
    { remove: true },
    { data: {} },
    { admin: true },
  ])
    assert.equal((await request("addMember", { ...add, ...bad })).status, 400);
  for (const bad of [
    { group: undefined },
    { name: " " },
    { name: 45 },
    { name: "甲".repeat(41) },
    { name: "接口组" },
    { name: "产品研发组" },
    { projects: [] },
  ])
    assert.equal(
      (await request("renameGroup", { ...rename, ...bad })).status,
      400,
    );
  for (const [op, arg] of [
    ["addMember", add],
    ["renameGroup", rename],
  ])
    assert.equal((await request(op, { ...arg, revision: 0 })).status, 409);
  assert.deepEqual(await snapshot(), before);
  const both = await Promise.all([
    request("addMember", add),
    request("addMember", add),
  ]);
  assert.deepEqual(both.map((v) => v.status).sort(), [200, 409]);
  const next = await snapshot();
  assert.equal(
    (await request("addMember", { ...add, revision: 2, manager: true })).status,
    409,
  );
  assert.deepEqual(await snapshot(), next);
});

test("工作组改名保留编号、历史和原成员，变更提交时复核管理员会话", async (t) => {
  const { db, request, rename, add, snapshot, token } = await setup(t);
  const before = await snapshot();
  const changed = await request("renameGroup", {
    ...rename,
    name: "  迭代一  ",
  });
  assert.equal(changed.status, 200);
  assert.equal(changed.id, "demo");
  assert.equal(changed.name, "迭代一");
  assert.match(changed.history[0].action, /产品研发组.*迭代一/);
  const after = await snapshot();
  assert.equal(after.revision, 2);
  for (const key of ["members", "data", "versions", "work", "heads", "events"])
    assert.equal(after[key], before[key]);
  const stale = {
    ...db,
    async write(sql, ...args) {
      await db.write("DELETE FROM security WHERE id=?", "session-" + token);
      return db.write(sql, ...args);
    },
  };
  assert.notEqual(
    (await request("addMember", { ...add, revision: 2 }, stale)).status,
    200,
  );
  assert.deepEqual(await snapshot(), after);
});

test("读取目录期间管理员会话被撤销，不能返回账号或工作组", async (t) => {
  const { db, request, token } = await setup(t);
  let revoked = false;
  const stale = {
    ...db,
    async all(sql, ...args) {
      const rows = await db.all(sql, ...args);
      if (!revoked)
        revoked = !!(await db.write(
          "DELETE FROM security WHERE id=?",
          "session-" + token,
        ));
      return rows;
    },
  };
  const reply = await request("adminDirectory", {}, stale);
  assert.ok(revoked);
  assert.equal(reply.status, 403);
  assert.equal(reply.accounts, undefined);
  assert.equal(reply.groups, undefined);
});

test("未初始化时请求管理员目录不能抢占站点创建人身份", async (t) => {
  const db = connect();
  t.after(() => db.close());
  const stranger = { id: randomUUID(), name: "其它身份" };
  for (const op of ["adminDirectory", "addMember", "renameGroup"]) {
    const r = await handle(db, stranger, { op }, "", "", false);
    assert.equal(r.status, 403);
    assert.equal((await db.one("SELECT count(*) AS n FROM security")).n, 0);
  }
});
