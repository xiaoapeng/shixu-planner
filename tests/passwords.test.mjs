import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { connect } from "../portable/sqlite.mjs";
import { handle } from "../src/server/service.ts";
import { authenticate, memberIdentity } from "../src/server/accounts.mjs";
import { owner } from "../portable/factory.mjs";
import { tokens, fingerprint } from "../src/server/tokens.ts";
import { passwordRequest } from "../portable/passwords.mjs";

async function fixture(t) {
  const db = connect();
  t.after(() => db.close());
  const password = randomUUID();
  const call = (op, params = {}, session = "") =>
    handle(db, owner, { op, ...params }, session, "", true);
  await call("read");
  const unlock = async (p) =>
    (await call("unlock", { password: p })).headers
      .get("set-cookie")
      ?.split(";")[0]
      .slice(3);
  const admin = await unlock(password);
  const { code } = await (
    await call("invite", { group: "demo", revision: 1 }, admin)
  ).json();
  const name = "受邀成员",
    original = randomUUID();
  const { key: member } = await authenticate(db, {
    mode: "register",
    name,
    code,
    password: original,
  });
  const request = (session, mode, fields = {}) =>
    passwordRequest(db, session, { mode, ...fields });
  const login = (password) =>
    authenticate(db, { mode: "login", name, password });
  const list = async () =>
    (await request({ admin }, "passwordList")).accounts[0];
  const reset = async (target) =>
    request({ admin }, "resetPassword", { ...target, password });
  return {
    db,
    call,
    admin,
    member,
    password,
    original,
    unlock,
    request,
    login,
    list,
    reset,
  };
}
test("验证身份、管理员权限与版本，临时密码仅能领取一次，不能进入工作台", async (t) => {
  const { db, call, member, list, reset, request, admin, login, original } =
    await fixture(t);
  const target = await list();
  assert.deepEqual(Object.keys(target).sort(), ["id", "name", "version"]);
  for (const session of [{}, { member }]) {
    await assert.rejects(request(session, "passwordList"));
    await assert.rejects(request(session, "resetPassword", target));
  }
  await assert.rejects(
    request({ admin }, "resetPassword", { ...target, password: randomUUID() }),
  );
  await assert.rejects(reset({ ...target, id: owner.id }));
  const sid = "member-session-" + (await fingerprint(member));
  const user = await memberIdentity(db, member);
  const mint = { op: "mint", scope: "write", name: "改密前", days: 1 };
  const { key: memberToken } = await tokens(db, user, mint, false, sid);
  assert.equal(
    (await handle(db, null, { op: "list" }, "", memberToken, true)).status,
    200,
  );
  const { temporary } = await reset(target);
  assert.equal(
    (await handle(db, null, { op: "list" }, "", memberToken, true)).status,
    401,
  );
  await assert.rejects(tokens(db, user, mint, false, sid), { status: 401 });
  await assert.rejects(reset(target), { status: 409 });
  assert.equal(await memberIdentity(db, member), null);
  await assert.rejects(login(original));
  const { code } = await (
    await call("invite", { group: "demo", revision: 2 }, admin)
  ).json();
  assert.ok(code);
  await assert.rejects(
    authenticate(db, {
      name: target.name,
      password: temporary,
      mode: "login",
      code,
    }),
    /请先修改临时密码/,
  );
  assert.ok(await db.one("SELECT 1 FROM security WHERE id='invite-demo'"));
  const { key } = await login(temporary);
  assert.equal(await memberIdentity(db, key), null);
  await assert.rejects(login(temporary));
  const finish = (next, repeat = next) =>
    request({ member: key }, "finishPassword", { next, repeat });
  await assert.rejects(finish(temporary));
  await assert.rejects(finish("123"));
  await assert.rejects(finish(randomUUID(), randomUUID()));
  const next = randomUUID();
  await finish(next);
  await assert.rejects(finish(randomUUID()));
  assert.equal(
    (await memberIdentity(db, (await login(next)).key)).id,
    target.id,
  );
  await assert.rejects(login(temporary));
});
test("重发、过期和并发重置，全部使过时凭据失效", async (t) => {
  const { db, request, list, reset, login } = await fixture(t);
  const target = await list();
  const results = await Promise.allSettled([reset(target), reset(target)]);
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  const { key } = await login(results.find((r) => r.value).value.temporary);
  const { temporary } = await reset(await list());
  const next = randomUUID();
  await assert.rejects(
    request({ member: key }, "finishPassword", { next, repeat: next }),
  );
  await db.write(
    "UPDATE security SET value=json_set(value,'$.temporaryUntil',1) WHERE id LIKE 'account-%'",
  );
  await assert.rejects(login(temporary));
});
test("本人改密验证旧密码，拒绝越权、短密码、重复密码，注销所有终端，保留其他账号", async (t) => {
  const {
    db,
    member,
    admin,
    original,
    password,
    login,
    unlock,
    request,
    list,
  } = await fixture(t);
  const other = await login(original);
  const second = await unlock(password);
  const target = await list();
  const change = (session, password, next, extra = {}) =>
    request(session, "changePassword", {
      password,
      next,
      repeat: next,
      ...extra,
    });
  const next = randomUUID();
  await assert.rejects(change({ member }, original, next, { id: owner.id }));
  await assert.rejects(change({ member }, randomUUID(), next));
  await assert.rejects(change({ member }, original, original));
  await assert.rejects(change({ member }, original, "12345678"));
  await change({ member }, original, next);
  assert.notEqual((await list()).version, target.version);
  for (const key of [member, other.key])
    assert.equal(await memberIdentity(db, key), null);
  await assert.rejects(login(original));
  const signed = await login(next);
  const replacement = randomUUID();
  await change({ admin }, password, replacement);
  for (const token of [admin, second])
    await assert.rejects(request({ admin: token }, "passwordList"));
  assert.ok(await memberIdentity(db, signed.key));
  assert.ok(!(await unlock(password)));
  assert.ok(await unlock(replacement));
});
test("旧库可选择启用 admin 恢复码，成员无权签发或撤销。旧版本、过期会话和重复使用被拒绝", async (t) => {
  const {
    db,
    request,
    admin,
    member,
    unlock,
    password,
    login,
    original,
    call,
  } = await fixture(t);
  const status = () => request({ admin }, "recoveryStatus");
  const start = await status();
  assert.equal(start.enabled, false);
  for (const session of [{}, { member }])
    for (const mode of ["recoveryStatus", "issueRecovery", "revokeRecovery"])
      await assert.rejects(
        request(session, mode, { password, version: start.version }),
      );
  const issue = (version, p = password) =>
    request({ admin }, "issueRecovery", { password: p, version });
  await assert.rejects(issue(start.version, randomUUID()));
  const first = await issue(start.version);
  assert.ok(first.code);
  assert.ok(
    !(
      await db.one("SELECT value FROM security WHERE id='admin-recovery'")
    ).value.includes(first.code),
  );
  assert.ok((await status()).enabled);
  await assert.rejects(issue(start.version), { status: 409 });
  const second = await issue((await status()).version);
  const next = randomUUID();
  const recover = (code, repeat = next) =>
    request({}, "recoverAdmin", { code, next, repeat });
  await assert.rejects(recover(first.code));
  await assert.rejects(recover(second.code, "bad"));
  const pat = await (
    await call("mint", { name: "隔离测试", scope: "admin", days: 1 }, admin)
  ).json();
  assert.ok(pat.key);
  const result = await Promise.allSettled([
    recover(second.code),
    recover(second.code),
  ]);
  assert.equal(result.filter((r) => r.status === "fulfilled").length, 1);
  await assert.rejects(status());
  assert.ok(!(await unlock(password)));
  assert.ok(await unlock(next));
  assert.ok(!(await db.one("SELECT 1 FROM security WHERE id LIKE 'pat-%'")));
  await assert.rejects(recover(second.code));
  assert.deepEqual(
    await memberIdentity(db, member),
    await memberIdentity(db, (await login(original)).key),
  );
});
test("撤销或主动改管理密码后，旧恢复码不可再用", async (t) => {
  const { admin, password, request } = await fixture(t);
  const adminOp = (mode, extra = {}) =>
    request({ admin }, mode, { password, ...extra });
  const issue = async () =>
    adminOp("issueRecovery", {
      version: (await adminOp("recoveryStatus")).version,
    });
  const next = randomUUID();
  const redeem = (code) =>
    request({}, "recoverAdmin", { code, next, repeat: next });
  const first = await issue();
  await adminOp("revokeRecovery", {
    version: (await adminOp("recoveryStatus")).version,
  });
  await assert.rejects(redeem(first.code));
  const second = await issue();
  await adminOp("changePassword", { next, repeat: next });
  await assert.rejects(redeem(second.code));
});
test("旧版同名 admin 成员沿用 member:admin，找回站点管理员后编号、权限和成员密码不变", async (t) => {
  const { db, member, request, admin, original, password, unlock } =
    await fixture(t);
  const user = await memberIdentity(db, member);
  const { value } = await db.one(
    "SELECT value FROM security WHERE id LIKE 'account-%'",
  );
  const account = JSON.parse(value);
  account.user.name = "admin";
  await db.write(
    "UPDATE security SET id='account-admin',value=? WHERE id LIKE 'account-%'",
    JSON.stringify(account),
  );
  const before = await db.one(
    "SELECT members,revision FROM teams WHERE id='demo'",
  );
  const { version } = await request({ admin }, "recoveryStatus");
  const { code } = await request({ admin }, "issueRecovery", {
    version,
    password,
  });
  const next = randomUUID();
  await request({}, "recoverAdmin", {
    code: code.toLowerCase().replaceAll("-", " "),
    next,
    repeat: next,
  });
  const { key } = await authenticate(db, {
    mode: "login",
    name: "member:admin",
    password: original,
  });
  assert.equal((await memberIdentity(db, key)).id, user.id);
  await assert.rejects(
    request({ member: key }, "issueRecovery", { password: original, version }),
    { status: 403 },
  );
  assert.deepEqual(
    await db.one("SELECT members,revision FROM teams WHERE id='demo'"),
    before,
  );
  assert.ok(await unlock(next));
});
