import assert from "node:assert/strict";
import test from "node:test";
import { EventEmitter, once } from "node:events";
import { request } from "node:http";
import { request as secureRequest } from "node:https";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { connect } from "../portable/sqlite.mjs";
import { makeServer } from "../portable/server.mjs";
import { createHealth } from "../portable/health.mjs";
import { startUnified } from "../portable/unified.mjs";
import { testConfig } from "./unified-fixture.mjs";

function visit(server, options = {}) {
  const { address: host, port } = server.address();
  return new Promise((resolve, reject) => {
    const send = options.ca ? secureRequest : request;
    const req = send(
      { host, port, path: "/healthz", agent: false, ...options },
      (res) => {
        let text = "";
        res.setEncoding("utf8");
        res.on("error", reject);
        res.on("data", (chunk) => (text += chunk));
        res.on("end", () =>
          resolve({ status: res.statusCode, headers: res.headers, text }),
        );
      },
    );
    req.on("error", reject);
    req.end();
  });
}

async function setup(t) {
  const db = connect();
  const dir = mkdtempSync(join(tmpdir(), "sx-health-"));
  mkdirSync(join(dir, "assets"));
  writeFileSync(
    join(dir, "index.html"),
    '<script src="/assets/app.js"></script><link rel="stylesheet" href="/assets/app.css">',
  );
  const js = join(dir, "assets", "app.js");
  writeFileSync(js, "app");
  writeFileSync(join(dir, "api-guide.md"), "guide");
  writeFileSync(join(dir, "shixu-planner.zip"), "archive");
  writeFileSync(join(dir, "assets", "app.css"), "body{}");
  const listeners = {};
  for (const name of ["phone", "control", "redirect", "ipv6"])
    listeners[name] = { listening: true };
  const limits = {
    active: 1,
    queued: 2,
    busy: 3,
    rateLimited: 4,
    attempts: new Map([["private", 99]]),
  };
  const health = createHealth(db, {
    service: () => listeners,
    limits,
    dir,
    slowMs: 0,
  });
  const server = makeServer(db, { health });
  listeners.desktop = server;
  health.observe(server);
  t.after(async () => {
    health.stop();
    await new Promise((done) => server.close(done));
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return { server, db, js, listeners, health };
}

test("本机健康检查严格核对方法、回环地址、Host 与来源，指标不含用户信息", async (t) => {
  const { server } = await setup(t);
  const previous = process.env.SHIXU_RELEASE;
  t.after(() => {
    if (previous === undefined) delete process.env.SHIXU_RELEASE;
    else process.env.SHIXU_RELEASE = previous;
  });
  process.env.SHIXU_RELEASE = "release-123";
  const first = await visit(server);
  assert.equal(first.status, 200);
  assert.match(first.headers["cache-control"], /no-store/);
  const report = JSON.parse(first.text);
  assert.equal(report.ok, true);
  assert.equal(report.release, "release-123");
  assert.equal(report.status, "ok");
  assert.equal(report.metrics.requests, 0);
  for (const [key, n] of Object.entries({
    loginActive: 1,
    loginQueued: 2,
    loginBusy: 3,
    loginRateLimited: 4,
  }))
    assert.equal(report.metrics[key], n);
  for (const key of [
    "rssBytes",
    "cpuPercent",
    "uptimeSec",
    "eventLoopP99Ms",
    "maxRequestMs",
  ])
    assert.ok(Number.isFinite(report.metrics[key]) && report.metrics[key] >= 0);
  process.env.SHIXU_RELEASE = "/private/build/";
  const seen = await visit(server, {
    path: "/login?account=private",
    headers: { cookie: "secret=private" },
  });
  assert.equal(seen.status, 200);
  const second = await visit(server);
  assert.ok(!second.text.includes("private"));
  const after = JSON.parse(second.text);
  assert.equal(after.release, "development");
  assert.equal(after.metrics.requests, 1);
  assert.equal(after.metrics.active, 0);
  assert.equal(after.metrics.slowRequests, 1);
  for (const invalid of [
    { method: "POST" },
    { headers: { host: "outside.test" } },
    { headers: { host: "127.0.0.1:1" } },
    { headers: { origin: "https://outside.test" } },
    { path: "/healthz?secret=x" },
  ]) {
    const r = await visit(server, invalid);
    assert.equal(r.status, 403);
    assert.ok(!r.text.includes("metrics"));
  }
});

test("资源丢失或数据库不可读报 503，单个外部入口降级与主动关闭手机分别报告", async (t) => {
  const { server, db, js, listeners } = await setup(t);
  const check = async (status, expected) => {
    const response = await visit(server);
    assert.equal(response.status, status);
    const data = JSON.parse(response.text);
    assert.equal(data.ok, status === 200);
    for (const [k, v] of Object.entries(expected)) assert.equal(data[k], v);
    return data;
  };
  listeners.ipv6.listening = false;
  const degraded = await check(200, { status: "degraded" });
  assert.equal(degraded.listeners.ipv6, false);
  listeners.ipv6.listening = true;
  for (const key of ["phone", "control", "redirect"])
    listeners[key].listening = false;
  await check(200, { status: "degraded" });
  listeners.mobileStopped = true;
  await check(200, { status: "ok", mobileStopped: true });
  writeFileSync(js, "");
  await check(503, { status: "unhealthy", assets: false, database: true });
  rmSync(js);
  await check(503, { assets: false });
  writeFileSync(js, "recovered");
  await check(200, { assets: true });
  const archive = join(js, "../../shixu-planner.zip");
  writeFileSync(archive, "");
  await check(503, { assets: false });
  writeFileSync(archive, "archive");
  t.mock.method(db, "one", async () => {
    throw Error("private");
  });
  const failed = await check(503, { database: false, assets: true });
  assert.ok(!JSON.stringify(failed).includes("private"));
});

test("监控计入未完成的普通请求，排除事件流，拒绝伪装成本机的来源", async (t) => {
  const { server, health } = await setup(t);
  const requests = new EventEmitter();
  health.observe(requests);
  const pending = new EventEmitter();
  requests.emit(
    "request",
    { url: "/api/events?group=demo" },
    new EventEmitter(),
  );
  requests.emit("request", { url: "/api/plan" }, pending);
  const metrics = async () => JSON.parse((await visit(server)).text).metrics;
  assert.equal((await metrics()).active, 1);
  pending.emit("close");
  assert.equal((await metrics()).active, 0);
  assert.equal((await metrics()).requests, 1);
  let status;
  const { port } = server.address();
  await health.handle(
    {
      headers: { host: "127.0.0.1:" + port },
      method: "GET",
      url: "/healthz",
      socket: {
        localAddress: "127.0.0.1",
        remoteAddress: "192.0.2.1",
        localPort: port,
      },
    },
    {
      setHeader() {},
      writeHead(code) {
        status = code;
        return this;
      },
      end() {},
    },
  );
  assert.equal(status, 403);
});

test("统一服务的控制页、手机 HTTPS 和 IPv6 均不暴露健康指标", async (t) => {
  const db = connect();
  const config = testConfig();
  const service = await startUnified(db, config);
  t.after(async () => {
    await service.close();
    db.close();
  });
  for (const response of [
    await visit(service.control),
    await visit(service.phone, {
      ca: service.certificate.toString(),
      servername: "",
    }),
    await visit(service.ipv6, {
      ca: config.cert,
      servername: config.hostname,
      headers: { host: config.hostname + ":" + service.ipv6.address().port },
    }),
  ]) {
    assert.ok(response.status >= 400);
    assert.ok(!response.text.includes("metrics"));
  }
});
