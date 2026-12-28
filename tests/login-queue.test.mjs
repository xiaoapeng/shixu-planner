import test from "node:test";
import assert from "node:assert/strict";
import { once, EventEmitter } from "node:events";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { connect } from "../portable/sqlite.mjs";
import { makeServer } from "../portable/server.mjs";
import { loginLimits } from "../portable/access.mjs";
import { adminCookie } from "./session-client.mjs";

async function fixture(t) {
  const db = connect();
  const limits = loginLimits();
  const server = makeServer(db, { limits });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    db.close();
  });
  const origin = "http://127.0.0.1:" + server.address().port;
  const admin = await adminCookie(server);
  const post = (fields, cookie = "", signal) =>
    fetch(origin + "/member", {
      method: "POST",
      redirect: "manual",
      headers: { origin, cookie },
      signal,
      body: new URLSearchParams(fields),
    });
  return { db, limits, admin, post };
}

function application() {
  const password = randomUUID();
  return {
    name: randomUUID().slice(0, 12),
    mode: "apply",
    password,
    repeat: password,
  };
}

async function waitUntil(check) {
  for (let i = 0; i < 100 && !check(); i++) await delay(5);
  assert.ok(check());
}

test("四人同时申请均可受理，同一来源十分钟最多受理五次", async (t) => {
  const { post, db, limits } = await fixture(t);
  const replies = await Promise.all(
    Array.from({ length: 4 }, () => post(application())),
  );
  assert.deepEqual(
    replies.map((r) => r.status),
    [303, 303, 303, 303],
  );
  assert.equal(
    (
      await db.one(
        "SELECT COUNT(*) AS n FROM security WHERE id LIKE 'signup-%'",
      )
    ).n,
    4,
  );
  assert.equal((await post(application())).status, 303);
  const limited = await post(application());
  assert.equal(limited.status, 429);
  assert.match(await limited.text(), /尝试过多/);
  assert.equal(limits.rateLimited, 1);
  assert.equal(limits.busy, 0);
  assert.equal(limits.active, 0);
  assert.equal(limits.queued, 0);
});

test("排队按到达顺序放行，取消、超时、队列已满和重复释放不会泄漏工作位", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const limits = loginLimits();
  const take = (client = new EventEmitter()) => limits.acquire(false, client);
  const a = await take(),
    b = await take();
  const cancel = new EventEmitter();
  const pending = take(cancel);
  const first = take();
  const others = Array.from({ length: 10 }, () => take());
  assert.equal(limits.active, 2);
  assert.equal(limits.queued, 12);
  assert.equal(await take(), null);
  const management = await limits.acquire(true, new EventEmitter());
  assert.equal(limits.active, 3);
  cancel.emit("close");
  assert.equal(await pending, null);
  assert.equal(limits.queued, 11);
  a();
  a();
  assert.equal(limits.queued, 10);
  const release = await first;
  t.mock.timers.tick(2001);
  assert.deepEqual(await Promise.all(others), Array(10).fill(null));
  assert.equal(limits.busy, 11);
  assert.equal(limits.queued, 0);
  release();
  b();
  management();
  assert.equal(limits.active, 0);
});

test("仅有效管理员会话的管理操作使用预留位，账号名和失效会话无权占用", async (t) => {
  const { post, admin, limits } = await fixture(t);
  const release = await limits.acquire(false, new EventEmitter());
  const second = await limits.acquire(false, new EventEmitter());
  const fake = post(
    { mode: "passwordList", name: "admin" },
    "sx-local-admin=invalid",
  );
  await waitUntil(() => limits.queued === 1);
  assert.equal((await post({ mode: "passwordList" }, admin)).status, 200);
  const management = await limits.acquire(true, new EventEmitter());
  const revoked = post({ mode: "passwordList" }, admin);
  await waitUntil(() => limits.queued === 2);
  assert.equal((await post({ mode: "logout" }, admin)).status, 303);
  management();
  assert.equal((await revoked).status, 401);
  release();
  second();
  assert.equal((await fake).status, 401);
  assert.equal(limits.active, 0);
});

test("排队断开和繁忙拒绝不扣次数，排队期间恢复出厂不可写入新站点", async (t) => {
  const { post, limits, db } = await fixture(t);
  const hold = () => limits.acquire(false, new EventEmitter());
  const a = await hold(),
    b = await hold();
  const controller = new AbortController();
  const aborted = post(application(), "", controller.signal);
  await waitUntil(() => limits.queued === 1);
  controller.abort();
  await assert.rejects(aborted, { name: "AbortError" });
  await waitUntil(() => limits.queued === 0);
  const clients = Array.from({ length: 12 }, () => new EventEmitter());
  const queued = clients.map((c) => limits.acquire(false, c));
  const busy = await post(application());
  assert.equal(busy.status, 503);
  assert.match(await busy.text(), /繁忙/);
  assert.equal(limits.busy, 1);
  for (const client of clients) client.emit("close");
  await Promise.all(queued);
  assert.equal(limits.attempts.get("apply:127.0.0.1")?.n ?? 0, 0);
  const pending = post(application());
  await waitUntil(() => limits.queued === 1);
  await db.write(
    "INSERT INTO security VALUES('site-generation',?,0)",
    randomUUID(),
  );
  a();
  b();
  const result = await pending;
  assert.match(await result.text(), /重置/);
  assert.equal(
    (
      await db.one(
        "SELECT COUNT(*) AS n FROM security WHERE id LIKE 'signup-%'",
      )
    ).n,
    0,
  );
  assert.equal(limits.active, 0);
});

test("只读检查不累计登录失败次数，恢复出厂仍要求有效会话和合法确认", async (t) => {
  const { post, admin, limits } = await fixture(t);
  assert.equal((await post({ mode: "inspect" })).status, 403);
  assert.equal((await post({ mode: "reset", name: "admin" })).status, 403);
  for (let i = 0; i < 11; i++)
    assert.equal((await post({ mode: "inspect" }, admin)).status, 200);
  assert.equal((await post({ mode: "reset", confirm: "" }, admin)).status, 400);
  assert.equal(
    (
      await post(
        { mode: "reset", version: "outdated", confirm: "恢复出厂设置" },
        admin,
      )
    ).status,
    409,
  );
  assert.equal(limits.active, 0);
});
