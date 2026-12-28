import test from "node:test";
import assert from "node:assert/strict";
import { testConfig } from "./unified-fixture.mjs";
import { setTimeout as delay } from "node:timers/promises";
import { once } from "node:events";
import { createServer, createConnection } from "node:net";
import { spawnSync } from "node:child_process";
import { mkdtempSync, existsSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { request } from "node:https";
import { connect } from "../portable/sqlite.mjs";
import { startUnified } from "../portable/unified.mjs";
import { adminCookie } from "./session-client.mjs";

const config = testConfig();
const { ip, hostname, cert: pem, ports } = config;
const httpOrigin = (server) => "http://" + ip + ":" + server.address().port;

function secureClient(server, ca, name) {
  const { address, port } = server.address();
  const host = (name ?? address) + ":" + port;
  return (path, body, headers = {}) =>
    new Promise((resolve, reject) => {
      const r = request(
        {
          host: address,
          agent: false,
          port,
          ca,
          // Keep TLS bound to the configured listener even when testing a wrong Host.
          servername: name ?? "",
          path,
          method: body ? "POST" : "GET",
          headers: {
            host,
            origin: "https://" + host,
            "x-shixu": "1",
            ...headers,
          },
        },
        (res) => {
          let text = "";
          res.setEncoding("utf8");
          res.on("data", (chunk) => (text += chunk));
          res.on("error", reject);
          res.on("end", () => resolve({ status: res.statusCode, text }));
        },
      );
      r.on("error", reject);
      r.end(body);
    });
}

test("统一服务遇到端口冲突后释放已绑定的地址，可重新启动并重复关闭", async (t) => {
  const db = connect();
  const occupied = createServer().listen(0, ip);
  const reserved = createServer().listen(0, ip);
  t.after(() => {
    occupied.close();
    reserved.close();
    db.close();
  });
  await Promise.all([once(occupied, "listening"), once(reserved, "listening")]);
  const settings = {
    ...config,
    ports: {
      ...ports,
      desktop: reserved.address().port,
      control: occupied.address().port,
    },
  };
  reserved.close();
  await once(reserved, "close");
  await assert.rejects(startUnified(db, settings), { code: "EADDRINUSE" });
  occupied.close();
  await once(occupied, "close");
  const service = await startUnified(db, settings);
  await service.close();
  await service.close();
  for (const name of Object.keys(ports))
    assert.equal(service[name].listening, false);
  assert.ok(await db.one("SELECT 1"));
});

test("统一服务共享初始化状态和来源限流，保留各入口的证书、来源、权限与独立关闭范围", async (t) => {
  const db = connect();
  const service = await startUnified(db, config);
  t.after(async () => {
    await service.close();
    db.close();
  });
  const { desktop, phone, control, redirect, ipv6, certificate } = service;
  for (const name of Object.keys(ports))
    assert.equal(service[name].address().address, name === "ipv6" ? "::1" : ip);
  const pc = httpOrigin(desktop),
    local = httpOrigin(control);
  const health = async () => (await fetch(pc + "/healthz")).json();
  assert.equal((await health()).listeners.ipv6, true);
  const lan = secureClient(phone, certificate.toString());
  const remote = secureClient(ipv6, pem, hostname);
  assert.match(
    await (await fetch(local)).text(),
    new RegExp(certificate.fingerprint256),
  );
  const bookmark = "/?group=demo&project=alpha";
  const jump = await fetch(httpOrigin(redirect) + bookmark, {
    redirect: "manual",
  });
  assert.equal(jump.status, 302);
  assert.equal(
    jump.headers.get("location"),
    "https://" + ip + ":" + phone.address().port + bookmark,
  );
  assert.equal(
    (await fetch(httpOrigin(redirect) + "/api/plan", { method: "POST" }))
      .status,
    403,
  );

  assert.equal((await remote("/")).status, 503);
  assert.equal((await remote("/member", "mode=setup")).status, 503);
  assert.match((await lan("/")).text, /设置管理员密码/);
  const cookie = await adminCookie(desktop);
  const read = JSON.stringify({ op: "read" });
  for (const visit of [lan, remote]) {
    assert.match((await visit("/")).text, /成员登录/);
    assert.equal(
      (await visit("/", undefined, { host: "other.test" })).status,
      403,
    );
    assert.equal(
      (await visit("/member", "mode=login", { origin: pc })).status,
      403,
    );
    assert.equal((await visit("/api/plan", read, { cookie })).status, 401);
  }
  const api = (body) =>
    fetch(pc + "/api/plan", {
      method: "POST",
      headers: { origin: pc, "x-shixu": "1", cookie },
      body: JSON.stringify(body),
    });
  const token = await api({ op: "mint", scope: "read", days: 1, name: "本机" });
  assert.equal(token.status, 200);
  const header = { "x-shixu-token": (await token.json()).key };
  assert.equal(
    (
      await fetch(pc + "/api/plan", {
        method: "POST",
        headers: { "x-shixu": "1", ...header },
        body: read,
      })
    ).status,
    200,
  );
  for (const visit of [lan, remote])
    assert.equal((await visit("/api/plan", read, header)).status, 403);

  // Both IPv4 listeners see the same client. The IPv6 source has a separate budget.
  const invalid = "mode=apply&name=x";
  for (let i = 0; i < 5; i++) {
    const reply = await fetch(pc + "/member", {
      method: "POST",
      headers: { origin: pc },
      body: invalid,
    });
    assert.match(await reply.text(), /账号需/);
  }
  assert.match((await lan("/member", invalid)).text, /尝试过多/);
  assert.match((await remote("/member", invalid)).text, /账号需/);
  const stop = (origin) =>
    fetch(local, { method: "POST", headers: { origin }, body: "action=stop" });
  assert.equal((await stop(pc)).status, 403);
  assert.equal((await lan("/")).status, 200);
  const stopped = Promise.all(
    [phone, control, redirect].map((s) =>
      once(s, "close", { signal: AbortSignal.timeout(3000) }),
    ),
  );
  assert.equal((await stop(local)).status, 200);
  await stopped;
  const report = await health();
  assert.equal(report.mobileStopped, true);
  assert.equal(report.listeners.phone, false);
  assert.equal(report.listeners.desktop && report.listeners.ipv6, true);
  assert.equal((await api({ op: "read" })).status, 200);
  assert.match((await remote("/")).text, /成员登录/);
});

test("网络入口暂不可用时独立恢复，证书更新失败保留旧证书", async (t) => {
  const db = connect();
  const occupied = createServer().listen(0, ip);
  await once(occupied, "listening");
  let creds;
  const service = await startUnified(db, {
    ...config,
    ports: { ...ports, phone: occupied.address().port },
    retryMs: 50,
    credentials: () => {
      if (!creds) throw Error("证书未就绪");
      return creds;
    },
  });
  t.after(async () => {
    if (occupied.listening) occupied.close();
    await service.close();
    db.close();
  });
  const pc = httpOrigin(service.desktop);
  assert.equal(service.phone, undefined);
  assert.equal(service.ipv6, undefined);
  assert.equal((await fetch(pc)).status, 200);
  occupied.close();
  await once(occupied, "close");
  creds = config;
  for (let i = 0; i < 100 && !(service.ipv6 && service.phone); i++)
    await delay(20);
  assert.ok(service.phone?.listening && service.ipv6?.listening);
  const next = testConfig();
  creds = { cert: next.cert, key: pem };
  assert.throws(() => service.reload());
  assert.equal(
    (await secureClient(service.ipv6, pem, hostname)("/")).status,
    503,
  );
  creds = next;
  service.reload();
  assert.equal(
    (await secureClient(service.ipv6, next.cert, hostname)("/")).status,
    503,
  );
  assert.equal((await fetch(pc)).status, 200);
});

test("电脑监听冲突或代理模式不允许启动统一服务", async (t) => {
  const db = connect();
  const occupied = createServer().listen(0, ip);
  await once(occupied, "listening");
  t.after(() => {
    occupied.close();
    db.close();
  });
  await assert.rejects(
    startUnified(db, {
      ...config,
      retryMs: 50,
      ports: { ...ports, desktop: occupied.address().port },
    }),
    { code: "EADDRINUSE" },
  );
  const prev = process.env.SHIXU_AUTH;
  try {
    process.env.SHIXU_AUTH = "proxy";
    await assert.rejects(startUnified(db, config), /独立账号/);
  } finally {
    if (prev === undefined) delete process.env.SHIXU_AUTH;
    else process.env.SHIXU_AUTH = prev;
  }
});

test("统一服务停服时可在宽限期内释放未完成握手的连接", async (t) => {
  const db = connect();
  const service = await startUnified(db, { ...config, drainMs: 30 });
  const listeners = [service.phone, service.ipv6];
  const accepted = listeners.map((s) => once(s, "connection"));
  const sockets = listeners.map((s) =>
    createConnection(s.address().port, s.address().address),
  );
  t.after(async () => {
    for (const s of sockets) s.destroy();
    await service.close();
    db.close();
  });
  await Promise.all(accepted);
  const timeout = AbortSignal.timeout(900);
  await Promise.race([
    service.close(),
    once(timeout, "abort").then(() => assert.fail("服务未按期关闭")),
  ]);
});

test("统一命令会拒绝丢失或为空的数据库，避免误建新站点", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "sx-start-"));
  const file = join(dir, "plans.sqlite");
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const empty of [false, true]) {
    if (empty) writeFileSync(file, "");
    const result = spawnSync(
      process.execPath,
      [
        "--experimental-strip-types",
        "portable/unified.mjs",
        "127.0.0.1",
        "::1",
        hostname,
        "unused.crt",
        "unused.key",
      ],
      {
        env: { ...process.env, SHIXU_DB: file, SHIXU_AUTH: "local" },
        timeout: 2000,
        encoding: "utf8",
      },
    );
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /已有数据库/);
    assert.equal(existsSync(file), empty);
  }
});
