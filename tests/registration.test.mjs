import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connect } from "../portable/sqlite.mjs";
import { owner } from "../portable/factory.mjs";
import { handle } from "../src/server/service.ts";
import { authenticate, memberIdentity } from "../src/server/accounts.mjs";
import { reviewRequests } from "../portable/registrations.mjs";

async function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), "shixu-review-"));
  const file = join(dir, "previous.sqlite");
  let db = connect(file);
  t.after(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const call = (op, fields = {}, session = "") =>
    handle(db, owner, { op, ...fields }, session, "", true);
  await call("read");
  const auth = await call("unlock", { password: randomUUID() });
  const admin = auth.headers.get("set-cookie").split(";")[0].slice(3);
  const old = { name: "原成员", password: randomUUID() };
  const invite = async (revision) =>
    (await (await call("invite", { group: "demo", revision }, admin)).json())
      .code;
  const { key } = await authenticate(db, {
    mode: "register",
    ...old,
    code: await invite(1),
  });
  const code = await invite(2);
  const review = (form, session = admin) => reviewRequests(db, session, form);
  const list = () => review({ mode: "registrationRequests" }).requests;
  const before = () =>
    db.one(
      "SELECT data,work,(SELECT count(*) FROM plan_versions) AS snapshots FROM teams WHERE id='demo'",
    );
  const restart = () => {
    db.close();
    db = connect(file);
    return db;
  };
  return { db, key, code, list, review, before, restart, admin, old };
}
const apply = (name) => {
  const password = randomUUID();
  return {
    mode: "apply",
    name,
    password,
    repeat: password,
    note: "  测试团队  ",
  };
};
const approve = (id) => ({
  mode: "approveRegistration",
  id,
  group: "demo",
  revision: "2",
});

test("旧库重启保留账号、会话、邀请、历史，审批前无权限，批准仅加入指定组", async (t) => {
  const f = await fixture(t);
  const original = await f.before();
  const prior = await memberIdentity(f.db, f.key);
  const request = apply("成员Ａ");
  const login = { mode: "login", name: "成员a", password: request.password };
  await authenticate(f.db, request);
  await assert.rejects(authenticate(f.db, login), /等待管理员审核/);
  await assert.rejects(
    authenticate(f.db, { ...login, password: randomUUID() }),
    /账号或密码错误/,
  );
  assert.equal(
    (
      await f.db.one(
        "SELECT count(*) n FROM security WHERE id LIKE 'account-%'",
      )
    ).n,
    1,
  );
  const [pending] = f.list();
  assert.deepEqual(Object.keys(pending).sort(), [
    "at",
    "expiry",
    "id",
    "name",
    "note",
    "reference",
  ]);
  assert.equal(pending.note, "测试团队");
  assert.equal(pending.name, "成员A");
  assert.ok(
    !JSON.stringify(await f.db.all("SELECT value FROM security")).includes(
      request.password,
    ),
  );
  let db = f.restart();
  assert.deepEqual(f.list(), [pending]);
  const accept = approve(pending.id);
  for (const invalid of [
    { revision: "1" },
    { group: "missing" },
    { revision: "2x" },
    { manager: "true" },
    { id: "missing" },
  ])
    assert.throws(() => f.review({ ...accept, ...invalid }));
  assert.throws(() => f.review(accept, f.key), /管理员|登录/);
  assert.throws(() => f.review({ mode: "registrationRequests" }, f.key));
  assert.deepEqual(f.list(), [pending]);
  assert.deepEqual(await f.before(), original);
  f.review(accept);
  assert.throws(() => f.review(accept), /处理|过期/);
  db = f.restart();
  assert.deepEqual(f.list(), []);
  assert.deepEqual(await memberIdentity(db, f.key), prior);
  const user = await memberIdentity(db, (await authenticate(db, login)).key);
  const state = await (await handle(db, user, { op: "read" }, "")).json();
  assert.equal(state.revision, 3);
  assert.equal(state.me.manager, false);
  assert.deepEqual(state.me.projects, []);
  assert.match(state.history[0].action, /注册/);
  assert.deepEqual(await f.before(), original);
  await authenticate(db, {
    mode: "register",
    name: "邀请码用户",
    password: randomUUID(),
    code: f.code,
  });
});

test("申请不能覆盖原账号和待审密码，拒绝、重申和过期均保护旧审批页面", async (t) => {
  const { db, list, review, old } = await fixture(t);
  const first = apply("账号甲");
  for (const invalid of [
    { name: "admin" },
    { note: "x".repeat(121) },
    { repeat: "" },
    { password: "abc", repeat: "abc" },
  ])
    await assert.rejects(authenticate(db, { ...first, ...invalid }));
  await authenticate(db, apply(old.name));
  assert.deepEqual(list(), []);
  await authenticate(db, { ...old, mode: "login" });
  const { receipt } = await authenticate(db, first);
  const [pending] = list();
  const repeated = await authenticate(db, apply(first.name), receipt);
  assert.ok(receipt && repeated.receipt === receipt);
  assert.deepEqual(list(), [pending]);
  review({ mode: "rejectRegistration", id: pending.id });
  await assert.rejects(
    authenticate(db, { ...first, mode: "login" }),
    /账号或密码错误/,
  );
  await authenticate(db, first);
  assert.throws(() => review(approve(pending.id)));
  const [next] = list();
  assert.notEqual(next.id, pending.id);
  await db.write("UPDATE security SET expiry=1 WHERE id LIKE 'signup-%'");
  assert.throws(() => review(approve(next.id)));
  assert.deepEqual(list(), []);
  await authenticate(db, first);
  assert.equal(list().length, 1);
});

test("审批中途失败时回滚账号和授权，原申请仍可审核", async (t) => {
  const { db, list, review, before } = await fixture(t);
  const original = await before();
  await authenticate(db, apply("重试成员"));
  const [request] = list();
  db.transaction((sql) => {
    sql.exec(
      "CREATE TEMP TRIGGER fail_review BEFORE UPDATE OF members ON teams BEGIN SELECT RAISE(ABORT, 'rollback review'); END;",
    );
  });
  assert.throws(() => review(approve(request.id)), /rollback review/);
  assert.deepEqual(list(), [request]);
  assert.deepEqual(await before(), original);
  assert.ok(
    !(await db.one("SELECT id FROM security WHERE id=?", "account-重试成员")),
  );
  db.transaction((sql) => {
    sql.exec("DROP TRIGGER fail_review");
  });
  review(approve(request.id));
  assert.deepEqual(list(), []);
});
