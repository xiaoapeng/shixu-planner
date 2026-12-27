import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { connect } from "../portable/sqlite.mjs";
import { handle } from "../src/server/service.ts";
import {
  authenticate,
  memberIdentity,
  signOut,
} from "../src/server/accounts.mjs";
import { phoneRequest } from "../portable/mobile.mjs";
const owner = { id: "standalone-owner", name: "本地用户" };
async function setup(t) {
  const db = connect();
  t.after(() => db.close());
  const call = (op, data = {}, session = "", local = true) =>
    handle(db, owner, { op, ...data }, session, "", local);
  await call("read");
  const admin = (await call("unlock", { password: randomUUID() })).headers
    .get("set-cookie")
    .split(";")[0]
    .slice(3);
  const invite = async (revision = 1) =>
    (await call("invite", { revision, group: "demo" }, admin)).json();
  return { db, admin, invite, call };
}
test("仅本地站点管理员可按组签发邀请码，旧版本、缺失组、撤销、过期被拒绝", async (t) => {
  const { db, admin, call, invite } = await setup(t);
  const args = { group: "demo", revision: 1 };
  assert.equal((await call("invite", args)).status, 403);
  assert.equal((await call("invite", args, admin, false)).status, 403);
  assert.equal(
    (await call("invite", { ...args, revision: 0 }, admin)).status,
    409,
  );
  assert.equal((await call("invite", { revision: 1 }, admin)).status, 400);
  const name = "成员甲",
    password = randomUUID();
  const { code, inviteVersion } = await invite();
  assert.ok(code);
  assert.equal(
    (await call("cancelInvite", { ...args, inviteVersion }, admin)).status,
    200,
  );
  await assert.rejects(
    authenticate(db, { mode: "register", code, name, password }),
  );
  const fresh = await invite();
  await db.write("UPDATE security SET expiry=1 WHERE id='invite-demo'");
  await assert.rejects(
    authenticate(db, { mode: "register", code: fresh.code, name, password }),
  );
});
test("注册与入组一次完成，一码一用，独立会话、只读、项目授权、组管理、移除和退出", async (t) => {
  const { db, admin, call, invite } = await setup(t);
  const { code } = await invite();
  const credentials = { name: "受邀甲", password: randomUUID() };
  const data = { ...credentials, mode: "register", code };
  for (const bad of [
    { password: "abcdefgh" },
    { name: " " },
    { code: randomUUID() },
  ])
    await assert.rejects(authenticate(db, { ...data, ...bad }));
  const first = await authenticate(db, data);
  const user = await memberIdentity(db, first.key);
  assert.notEqual(user.id, owner.id);
  await assert.rejects(authenticate(db, { ...data, name: "受邀乙" }));
  await assert.rejects(
    authenticate(db, { ...credentials, mode: "login", password: randomUUID() }),
  );
  const { key } = await authenticate(db, { ...credentials, mode: "login" });
  assert.deepEqual(await memberIdentity(db, key), user);
  const ask = (op, args = {}) =>
    phoneRequest(db, "member", { op, ...args }, user);
  assert.equal((await ask("join")).status, 403);
  assert.equal((await ask("unlock")).status, 403);
  const { id } = await (await call("create", { name: "内部组" }, admin)).json();
  assert.equal((await (await ask("list")).json()).groups.length, 1);
  assert.equal((await ask("read", { group: id })).status, 403);
  const read = async () => await (await ask("read")).json();
  const state = await read();
  assert.equal(state.me.manager, false);
  assert.equal((await ask("save", state)).status, 403);
  const role = async (opts) =>
    call(
      "grant",
      { id: user.id, revision: (await read()).revision, ...opts },
      admin,
    );
  assert.equal((await role({ projects: ["alpha"] })).status, 200);
  const project = await read();
  assert.deepEqual(project.me.projects, ["alpha"]);
  assert.equal((await ask("save", project)).status, 200);
  await role({ manager: true });
  assert.equal((await read()).me.manager, true);
  assert.equal((await read()).admin, false);
  assert.equal((await ask("grant")).status, 403);
  assert.equal((await role({ remove: true })).status, 200);
  assert.equal((await ask("read")).status, 403);
  await signOut(db, key);
  assert.equal(await memberIdentity(db, key), null);
});

test("邀请并发抢用只允许一名成员入组，原账号持另一组邀请加入，旧账号不会借新码提权", async (t) => {
  const { db, admin, call, invite } = await setup(t);
  const { code } = await invite(),
    password = randomUUID();
  const results = await Promise.allSettled(
    ["用户一", "用户二"].map((name) =>
      authenticate(db, { mode: "register", code, name, password }),
    ),
  );
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  const user = await memberIdentity(
    db,
    results.find((r) => r.status === "fulfilled").value.key,
  );
  const { id } = await (
    await call("create", { name: "另一个组" }, admin)
  ).json();
  const { code: more } = await (
    await call("invite", { group: id, revision: 1 }, admin)
  ).json();
  const { key } = await authenticate(db, {
    mode: "login",
    name: user.name,
    password,
    code: more,
  });
  assert.deepEqual(await memberIdentity(db, key), user);
  const member = await (
    await phoneRequest(db, "member", { op: "read", group: id }, user)
  ).json();
  assert.equal(member.me.manager, false);
  assert.equal(member.mobile, "member");
});

test("重开只读到邀请签发标记，旧窗口不能替换或撤销新码", async (t) => {
  const { db, admin, call, invite } = await setup(t);
  const args = { group: "demo", revision: 1 };
  const first = await invite();
  const status = async () =>
    (await call("inviteStatus", { group: "demo" }, admin)).json();
  assert.equal((await call("inviteStatus", args)).status, 403);
  assert.deepEqual(await status(), {
    inviteVersion: first.inviteVersion,
    expiry: first.expiry,
  });
  assert.ok(first.inviteVersion);
  assert.notEqual(
    first.inviteVersion,
    (await db.one("SELECT value FROM security WHERE id='invite-demo'")).value,
  );
  const stale = { ...args, inviteVersion: first.inviteVersion };
  const fresh = await (await call("invite", stale, admin)).json();
  assert.ok(fresh.code && fresh.code !== first.code);
  for (const op of ["invite", "cancelInvite"]) {
    assert.equal((await call(op, stale, admin)).status, 409);
    assert.equal(
      (await call(op, { ...args, inviteVersion: 42 }, admin)).status,
      400,
    );
  }
  const current = { ...args, inviteVersion: (await status()).inviteVersion };
  assert.equal(current.inviteVersion, fresh.inviteVersion);
  assert.equal((await call("cancelInvite", current)).status, 403);
  assert.equal((await call("cancelInvite", args, admin)).status, 400);
  assert.equal(
    (await call("cancelInvite", { ...current, revision: 0 }, admin)).status,
    409,
  );
  assert.equal((await call("cancelInvite", current, admin)).status, 200);
  assert.equal((await call("cancelInvite", current, admin)).status, 409);
  assert.deepEqual(await status(), { inviteVersion: "", expiry: 0 });
});

test("授权拒绝畸形数据，保留省略字段，版本过期时不能覆盖或移除", async (t) => {
  const { db, admin, invite, call } = await setup(t);
  const { code } = await invite();
  const { key } = await authenticate(db, {
    mode: "register",
    code,
    name: "权限测试",
    password: randomUUID(),
  });
  const { id } = await memberIdentity(db, key);
  const grant = (data, revision = 2) =>
    call("grant", { id, revision, ...data }, admin);
  assert.equal(
    (await call("grant", { id, revision: 2, manager: true })).status,
    403,
  );
  for (const bad of [
    {},
    { manager: 1 },
    { manager: "false" },
    { projects: null },
    { projects: "alpha" },
    { projects: ["alpha", "不存在"] },
    { projects: ["alpha", "alpha"] },
    { projects: [1] },
    { remove: "true" },
    { remove: true, projects: [] },
  ]) {
    assert.equal((await grant(bad)).status, 400);
  }
  assert.equal((await grant({ projects: ["alpha"] })).status, 200);
  assert.equal((await grant({ manager: true })).status, 409);
  assert.equal((await grant({ remove: true })).status, 409);
  assert.equal((await grant({ manager: true }, 3)).status, 200);
  const state = await (await grant({ projects: [] }, 4)).json();
  const user = state.members.find((x) => x.id === id);
  assert.equal(user.manager, true);
  assert.deepEqual(user.projects, []);
});

test("同一签发标记并发替换或撤销只允许一次写入", async (t) => {
  const { admin, call, invite } = await setup(t);
  const { inviteVersion } = await invite();
  const args = { group: "demo", revision: 1, inviteVersion };
  const results = await Promise.all([
    call("invite", args, admin),
    call("invite", args, admin),
    call("cancelInvite", args, admin),
  ]);
  assert.deepEqual(results.map((res) => res.status).sort(), [200, 409, 409]);
});
