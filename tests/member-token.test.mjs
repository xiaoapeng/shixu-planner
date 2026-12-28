import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import { connect } from "../portable/sqlite.mjs";
import { makeServer } from "../portable/server.mjs";
import { adminCookie } from "./session-client.mjs";

test("已上线独立版成员自管 Token，权限、组列表与当前账号同步，凭据不能自行入组", async (t) => {
  const db = connect(),
    server = makeServer(db);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.closeAllConnections();
    server.close();
    db.close();
  });
  const origin = "http://127.0.0.1:" + server.address().port;
  const admin = await adminCookie(server);
  const send = async (headers, op, options = {}) => {
    const response = await fetch(origin + "/api/plan", {
      method: "POST",
      headers: { origin, "x-shixu": "1", ...headers },
      body: JSON.stringify({ op, ...options }),
    });
    return { status: response.status, ...(await response.json()) };
  };
  const site = (op, fields) => send({ cookie: admin }, op, fields);
  await site("list");
  await site("create", { name: "其他工作组" });
  const { code } = await site("invite", { group: "demo", revision: 1 });
  const password = randomUUID();
  const response = await fetch(origin + "/member", {
    method: "POST",
    headers: { origin },
    body: new URLSearchParams({
      mode: "register",
      code,
      name: "个人成员",
      password,
    }),
    redirect: "manual",
  });
  const cookie = response.headers
    .getSetCookie()
    .find((c) => c.startsWith("sx-local-member="))
    .split(";")[0];
  const member = (op, fields) => send({ cookie }, op, fields);
  const args = { name: "测试", scope: "write", days: 1 };
  assert.equal((await member("mint", { ...args, scope: "admin" })).status, 403);
  assert.equal((await member("mint", { ...args, days: 45 })).status, 400);
  for (const op of ["mint", "tokens", "revoke"])
    assert.equal(
      (await member(op, { ...args, viewer: "other-account" })).status,
      409,
    );
  const { key } = await member("mint", args);
  assert.ok(key);
  const token = (op, fields) => send({ "x-shixu-token": key }, op, fields);
  const { groups } = await token("list");
  assert.deepEqual(
    groups.map((g) => g.id),
    ["demo"],
  );
  const hidden = (await site("list")).groups.find((g) => g.id !== "demo").id;
  for (const op of [
    "join",
    "read",
    "report",
    "versions",
    "tokens",
    "mint",
    "grant",
    "create",
    "adminDirectory",
  ])
    assert.equal((await token(op, { group: hidden })).status, 403, op);
  const state = await token("read", { group: "demo" });
  assert.equal(state.me.name, "个人成员");
  assert.equal(state.work, undefined);
  const id = state.me.id;
  const edit = (revision) => ({
    group: "demo",
    revision,
    ops: [{ op: "set", path: ["projects", "alpha", "name"], value: "更名" }],
  });
  assert.equal((await token("batch", edit(state.revision))).status, 403);
  const grant = (revision, fields) =>
    site("grant", { group: "demo", id, revision, ...fields });
  const granted = await grant(state.revision, { projects: ["alpha"] });
  assert.equal((await token("batch", edit(state.revision))).status, 409);
  const saved = await token("batch", edit(granted.revision));
  assert.equal(saved.status, 200);
  const downgraded = await grant(saved.revision, { projects: [] });
  assert.equal((await token("batch", edit(downgraded.revision))).status, 403);
  assert.equal(
    (await grant(downgraded.revision, { remove: true })).status,
    200,
  );
  assert.equal((await token("read", { group: "demo" })).status, 403);
  assert.deepEqual((await token("list")).groups, []);
  assert.equal((await token("join", { group: "demo" })).status, 403);
  const { tokens } = await member("tokens");
  assert.equal(tokens.length, 1);
  assert.ok(!JSON.stringify(tokens).includes(key));
  assert.deepEqual((await site("tokens")).tokens, []);
  await member("revoke", { id: tokens[0].id });
  assert.equal((await token("list")).status, 401);
  const second = await member("mint", args);
  assert.ok(second.key);
  const next = randomUUID();
  const changed = await fetch(origin + "/member", {
    method: "POST",
    headers: { origin, cookie },
    body: new URLSearchParams({
      mode: "changePassword",
      password,
      next,
      repeat: next,
    }),
  });
  assert.equal(changed.status, 200);
  assert.equal(
    (await send({ "x-shixu-token": second.key }, "list")).status,
    401,
  );
  assert.equal((await member("tokens")).status, 401);
});
