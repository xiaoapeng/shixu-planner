import test from "node:test";
import assert from "node:assert/strict";
import { connect } from "../portable/sqlite.mjs";
import { handle, endpoint } from "../src/server/service.ts";
import { makeServer } from "../portable/server.mjs";
const owner = { id: "owner", name: "甲" },
  reader = { id: "second", name: "乙" };
async function fixture(t) {
  const db = connect();
  t.after(() => db.close());
  const call = async (op, opts = {}, user = owner, cookie = "", pat = "") => {
    const r = await handle(db, user, { op, ...opts }, cookie, pat);
    const value = await r.json();
    return {
      ...value,
      status: r.status,
      session: r.headers.get("set-cookie")?.split(";")[0].slice(3),
    };
  };
  const plan = await call("read");
  assert.equal(plan.status, 200);
  return { db, plan, call };
}
const path = ["projects", "alpha", "features", "a", "tasks", "at0", "start"];
const ops = [{ op: "set", path, value: "2027-01-06" }];
test("新成员默认只读，未加入前不返回数据，非管理员不可授权", async (t) => {
  const { call } = await fixture(t);
  assert.equal((await call("read", {}, reader)).status, 403);
  const join = await call("join", {}, reader);
  assert.equal(join.me.manager, false);
  assert.deepEqual(join.me.projects, []);
  assert.equal(
    (await call("batch", { ops, revision: join.revision }, reader)).status,
    403,
  );
  assert.equal(
    (
      await call(
        "grant",
        { id: reader.id, manager: true, revision: join.revision },
        reader,
      )
    ).status,
    403,
  );
  assert.equal((await call("read", {}, null)).status, 401);
});
test("版本冲突拒绝覆盖，变更可被其他客户端轮询发现", async (t) => {
  const { call, plan } = await fixture(t);
  const args = { revision: plan.revision, ops };
  const responses = await Promise.all([
    call("batch", args),
    call("batch", args),
  ]);
  assert.deepEqual(responses.map((r) => r.status).sort(), [200, 409]);
  const latest = await call("poll", {
    revision: plan.revision,
    admin: false,
    setup: true,
  });
  assert.equal(latest.revision, 2);
  assert.equal(
    (await call("poll", { revision: 2, admin: false, setup: true })).same,
    true,
  );
});
test("预览无副作用，非法批修改整批回滚，读取报告", async (t) => {
  const { call, plan } = await fixture(t);
  const preview = await call("preview", { ops, project: "alpha" });
  assert.equal(preview.projects[0].features[0].tasks[0].end, "2027-01-11");
  assert.equal(
    (
      await call("batch", {
        ops: [...ops, { op: "set", path: ["projects", "bad"], value: 0 }],
        revision: 1,
      })
    ).status,
    400,
  );
  assert.equal((await call("read")).revision, plan.revision);
  assert.equal(
    (await call("report", { from: "2027-01-04", to: "2027-01-04" })).loads
      .length,
    8,
  );
});
test("管理员初始化、项目级授权、撤权立即约束既有 Token", async (t) => {
  const { call } = await fixture(t);
  const password = crypto.randomUUID();
  assert.equal((await call("unlock", { password }, reader)).status, 403);
  const { session } = await call("unlock", { password });
  assert.ok(session);
  assert.equal(
    (await call("unlock", { password: crypto.randomUUID() })).status,
    403,
  );
  const j = await call("join", {}, reader);
  const grant = await call(
    "grant",
    { id: reader.id, projects: ["alpha"], revision: j.revision },
    owner,
    session,
  );
  const { key } = await call(
    "mint",
    { scope: "write", days: 1, name: "测试" },
    reader,
  );
  assert.ok(key);
  const result = await call(
    "batch",
    { ops, revision: grant.revision },
    null,
    "",
    key,
  );
  assert.equal(result.status, 200);
  assert.equal(
    (
      await call(
        "batch",
        {
          ops: [
            { op: "set", path: ["projects", "beta", "name"], value: "越权" },
          ],
          revision: result.revision,
        },
        null,
        "",
        key,
      )
    ).status,
    403,
  );
  const revoke = await call(
    "grant",
    { id: reader.id, projects: [], revision: result.revision },
    owner,
    session,
  );
  assert.equal(
    (await call("batch", { ops, revision: revoke.revision }, null, "", key))
      .status,
    403,
  );
  const group = await call("create", { name: "空白组" }, owner, session);
  const clean = await call("read", { group: group.id });
  assert.equal(clean.data.people.length, 0);
  assert.equal((await call("read", { group: group.id }, reader)).status, 403);
});
test("只读 Token 不可提权，撤销及到期生效", async (t) => {
  const { call, db } = await fixture(t);
  const mint = { scope: "read", name: "test", days: 7 };
  assert.equal((await call("mint", { ...mint, scope: "admin" })).status, 403);
  const { key } = await call("mint", mint);
  const use = (op, b = {}) => call(op, b, null, "", key);
  assert.equal((await use("read")).status, 200);
  assert.equal((await use("batch", { ops, revision: 1 })).status, 403);
  assert.equal((await use("unlock")).status, 403);
  const { tokens } = await call("tokens");
  assert.equal(tokens.length, 1);
  assert.ok(!JSON.stringify(tokens).includes(key));
  await call("revoke", { id: tokens[0].id }, reader);
  assert.equal((await use("read")).status, 200);
  await call("revoke", { id: tokens[0].id });
  assert.equal((await use("read")).status, 401);
  const next = await call("mint", mint);
  await db.write("UPDATE security SET expiry=1 WHERE id LIKE 'pat-%'");
  assert.equal((await call("read", {}, null, "", next.key)).status, 401);
});
test("HTTP 适配器与 AI 客户端请求头", async (t) => {
  const { db, call } = await fixture(t);
  const { key } = await call("mint", { scope: "write", name: "cli", days: 1 });
  const srv = makeServer(db);
  await new Promise((done) => srv.listen(0, "127.0.0.1", done));
  t.after(() => srv.close());
  const url = "http://127.0.0.1:" + srv.address().port + "/api/plan";
  const submit = (headers) =>
    fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify({ op: "batch", ops, revision: 1 }),
    });
  assert.equal((await submit({})).status, 403);
  const r = await submit({ "x-shixu": "1", "x-shixu-token": key });
  assert.equal(r.status, 200);
  assert.equal((await r.json()).applied, 1);
});
