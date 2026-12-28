import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { request } from "node:https";
import { X509Certificate, randomUUID } from "node:crypto";
import { connect } from "../portable/sqlite.mjs";
import { handle } from "../src/server/service.ts";
import { ipv6Server } from "../portable/ipv6.mjs";

const hostname = "planner.test";
const pem = execFileSync(
  "openssl",
  [
    "req",
    "-x509",
    "-newkey",
    "ec",
    "-pkeyopt",
    "ec_paramgen_curve:P-256",
    "-nodes",
    "-days",
    "1",
    "-subj",
    "/CN=planner.test",
    "-addext",
    "subjectAltName=DNS:planner.test",
    "-keyout",
    "-",
    "-out",
    "-",
  ],
  { stdio: ["ignore", "pipe", "pipe"] },
);
const cert = new X509Certificate(pem).toString();
const options = { address: "::1", hostname, key: pem, cert, port: 0 };

test("IPv6 仅允许指定的本地地址和匹配的域名证书", (t) => {
  const db = connect();
  t.after(() => db.close());
  for (const address of [
    "::",
    "0.0.0.0",
    "192.168.0.1",
    "2001:db8::8",
    "::ffff:127.0.0.1",
  ])
    assert.throws(() => ipv6Server(db, { ...options, address }), /IPv6/);
  for (const name of [
    "wrong.test",
    "planner.test:8789",
    "https://planner.test",
    "planner.test/path",
  ])
    assert.throws(() => ipv6Server(db, { ...options, hostname: name }), /域名/);
});

test("独立 IPv6 HTTPS 入口禁止初始化，校验域名、来源、登录、计划版本与登出", async (t) => {
  const db = connect();
  const server = ipv6Server(db, options);
  t.after(() => {
    server.close();
    server.closeAllConnections();
    db.close();
  });
  await once(server, "listening");
  assert.equal(server.address().address, "::1");
  const host = hostname + ":" + server.address().port;
  const origin = "https://" + host;
  const visit = (path, body, headers = {}) =>
    new Promise((resolve, reject) => {
      const r = request(
        {
          host: "::1",
          port: server.address().port,
          servername: hostname,
          ca: cert,
          method: body ? "POST" : "GET",
          path,
          headers: { host, origin, "x-shixu": "1", ...headers },
        },
        (res) => {
          let text = "";
          res.setEncoding("utf8");
          res.on("data", (chunk) => (text += chunk));
          res.on("end", () =>
            resolve({ status: res.statusCode, headers: res.headers, text }),
          );
        },
      );
      r.on("error", reject);
      r.end(body);
    });
  const password = randomUUID();
  const login = new URLSearchParams({
    mode: "login",
    name: "admin",
    password,
    repeat: password,
  }).toString();
  assert.equal((await visit("/")).status, 503);
  assert.equal(
    (await visit("/member", login.replace("mode=login", "mode=setup"))).status,
    503,
  );
  assert.equal(
    await db.one("SELECT 1 FROM security WHERE id='password'"),
    undefined,
  );
  const init = await handle(
    db,
    { id: "standalone-owner", name: "admin" },
    { op: "unlock", password },
  );
  assert.equal(init.status, 200);
  assert.equal(
    (await visit("/", undefined, { host: "other.test" })).status,
    403,
  );
  assert.equal(
    (await visit("/member", login, { origin: "https://other.test" })).status,
    403,
  );
  assert.match((await visit("/")).text, /成员登录/);
  // Some HTTPS clients omit the non-default port in Host. Only the public
  // login page may be served to this spelling, never protected content.
  assert.match(
    (await visit("/", undefined, { host: hostname })).text,
    /成员登录/,
  );
  assert.equal((await visit("/member", login, { host: hostname })).status, 403);
  assert.equal(
    (await visit("/", undefined, { host: hostname + ":9999" })).status,
    403,
  );
  assert.equal((await visit("/api/plan", '{"op":"read"}')).status, 401);
  const auth = await visit("/member", login);
  assert.equal(auth.status, 303);
  const session = auth.headers["set-cookie"][0];
  assert.match(session, /^__Host-admin=.*HttpOnly.*Secure/);
  const cookie = session.split(";")[0];
  assert.equal(
    (await visit("/", undefined, { host: hostname, cookie })).status,
    403,
  );
  const plan = (arg) => visit("/api/plan", JSON.stringify(arg), { cookie });
  const { revision, data } = JSON.parse((await plan({ op: "read" })).text);
  assert.equal(
    (await plan({ op: "save", revision: revision - 1, data })).status,
    409,
  );
  assert.equal((await plan({ op: "save", revision, data: {} })).status, 400);
  assert.equal((await visit("/member", "mode=logout", { cookie })).status, 303);
  assert.equal((await plan({ op: "read" })).status, 401);
  await db.write("DELETE FROM security WHERE id='password'");
  assert.equal(
    (await visit("/member", login.replace("mode=login", "mode=setup"))).status,
    503,
  );
});
