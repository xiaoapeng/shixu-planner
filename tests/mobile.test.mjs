import test from "node:test";
import assert from "node:assert/strict";
import { connect } from "../portable/sqlite.mjs";
import { handle } from "../src/server/service.ts";
import { phoneRequest } from "../portable/mobile.mjs";
test("手机服务端限制只读、管理与凭据，编辑沿用版本检查和数据校验", async (t) => {
  const db = connect();
  t.after(() => db.close());
  const editor = { id: "member-editor", name: "编辑者" };
  const ask = (op, access, data = {}) =>
    phoneRequest(db, access, { ...data, op }, editor);
  assert.equal((await ask("read", null)).status, 403);
  for (const mode of ["read", "edit"])
    assert.equal((await ask("read", mode)).status, 403);
  const { data, revision } = await (await ask("read", "member")).json();
  const args = { data, revision };
  for (const op of [
    "unlock",
    "mint",
    "tokens",
    "grant",
    "join",
    "batch",
    "create",
  ])
    assert.equal((await ask(op, "member")).status, 403);
  assert.equal((await ask("save", "read", args)).status, 403);
  assert.equal(
    (await ask("save", "member", { ...args, data: {} })).status,
    400,
  );
  assert.equal((await ask("save", "member", args)).status, 200);
  assert.equal((await ask("save", "member", args)).status, 409);
});

test("手机 8787 只允许跳转到固定登录入口并保留项目定位，拒绝转发 API", async () => {
  const { redirectTarget } = await import("../portable/mobile.mjs");
  assert.equal(
    redirectTarget("192.168.12.12", "GET", "/?group=demo&project=alpha"),
    "https://192.168.12.12:8789/?group=demo&project=alpha",
  );
  assert.equal(redirectTarget("192.168.12.12", "GET", "//example.org/"), null);
  assert.equal(redirectTarget("192.168.12.12", "POST", "/api/plan"), null);
});

test("统一登录禁止配对旁路，HTTPS 仅允许同源退出，旧会话失效", async (t) => {
  const { mobileServers } = await import("../portable/mobile.mjs");
  const { request } = await import("node:https");
  const { once } = await import("node:events");
  const db = connect();
  const { phone, control, stop, certificate } = mobileServers(
    db,
    "127.0.0.1",
    18789,
    18790,
  );
  t.after(() => {
    stop();
    db.close();
  });
  control.listen(18790, "127.0.0.1");
  await once(control, "listening");
  phone.listen(18789, "127.0.0.1");
  await once(phone, "listening");
  const local = "http://127.0.0.1:18790",
    mobile = "https://127.0.0.1:18789";
  const page = await fetch(local);
  assert.equal(page.headers.get("referrer-policy"), "same-origin");
  const visit = (path, cookie = "", form) =>
    new Promise((resolve, reject) => {
      const req = request(
        mobile + path,
        {
          ca: certificate.toString(),
          method: form || path === "/api/plan" ? "POST" : "GET",
          headers: { origin: mobile, cookie, "x-shixu": "1" },
        },
        (r) => {
          let text = "";
          r.on("data", (chunk) => (text += chunk));
          r.on("end", () =>
            resolve({ status: r.statusCode, headers: r.headers, text }),
          );
        },
      );
      req.on("error", reject);
      req.end(
        form
          ? new URLSearchParams(form).toString()
          : path === "/api/plan"
            ? JSON.stringify({ op: "read" })
            : undefined,
      );
    });

  assert.match((await visit("/")).text, /设置管理员密码/);
  assert.equal((await visit("/pair")).status, 403);
  const post = (origin) =>
    fetch(local, { method: "POST", headers: { origin }, body: "code=invalid" });
  assert.equal((await post("https://example.org")).status, 403);
  assert.equal((await post(local)).status, 403);
  assert.equal((await visit("/api/plan")).status, 401);
  const user = { id: "standalone-owner", name: "本地用户" };
  const password = crypto.randomUUID();
  const unlock = await handle(db, user, {
    op: "unlock",
    password: crypto.randomUUID(),
  });
  await handle(db, user, { op: "list" }, "");
  const token = unlock.headers.get("set-cookie").split(";")[0].slice(3);
  const { code } = await (
    await handle(
      db,
      user,
      { op: "invite", group: "demo", revision: 1 },
      token,
      "",
      true,
    )
  ).json();
  const joined = await visit("/member", "", {
    mode: "register",
    name: "新成员",
    password,
    code,
  });
  assert.equal(joined.status, 303);
  const session = joined.headers["set-cookie"]
    .find((c) => c.startsWith("__Host-member="))
    .split(";")[0];
  const payload = JSON.parse((await visit("/api/plan", session)).text);
  assert.equal(payload.mobile, "member");
  assert.equal(payload.me.manager, false);
  assert.equal(payload.me.name, "新成员");
  async function postToken(body, headers) {
    return new Promise((resolve, reject) => {
      const req = request(
        mobile + "/api/plan",
        {
          ca: certificate.toString(),
          method: "POST",
          headers: { "x-shixu": "1", ...headers },
        },
        (res) => {
          let text = "";
          res.on("data", (d) => (text += d));
          res.on("end", () => resolve({ status: res.statusCode, text }));
        },
      );
      req.on("error", reject);
      req.end(JSON.stringify(body));
    });
  }
  const mint = await postToken(
    { op: "mint", scope: "read", name: "手机", days: 1 },
    { cookie: session, origin: mobile },
  );
  assert.equal(mint.status, 200);
  const pat = { "x-shixu-token": JSON.parse(mint.text).key };
  const read = { op: "read", group: "demo" };
  assert.equal((await postToken(read, pat)).status, 200);
  assert.equal(
    (await postToken(read, { ...pat, cookie: session })).status,
    403,
  );
  assert.equal(
    (await postToken(read, { ...pat, origin: "https://other.test" })).status,
    403,
  );
  assert.equal((await postToken({ op: "batch" }, pat)).status, 403);
  assert.equal(
    (await postToken(read, { "x-shixu-token": "sx_" + crypto.randomUUID() }))
      .status,
    403,
  );
  const signedOut = await visit("/member", session, { mode: "logout" });
  assert.equal(signedOut.status, 303);
  assert.equal(signedOut.headers.location, "/login");
  assert.equal(signedOut.headers["set-cookie"].length, 2);
  assert.equal(
    (await visit("/member", session, { mode: "logout" })).status,
    303,
  );
  assert.equal((await visit("/api/plan", session)).status, 401);
  const again = await visit("/member", "", {
    name: "新成员",
    password,
    mode: "login",
    back: encodeURIComponent("/?group=demo&project=alpha"),
  });
  assert.equal(again.headers.location, "/?group=demo&project=alpha");
});
test("账号模式下只读成员可查看本组历史，编辑成员创建评审需核对版本", async (t) => {
  const db = connect();
  t.after(() => db.close());
  const manager = { id: "member-manager", name: "负责人" },
    reader = { id: "member-reader", name: "成员" };
  const ask = (user, op, args = {}) =>
    phoneRequest(db, "member", { op, ...args }, user);
  await ask(manager, "read");
  assert.equal((await ask(reader, "versions")).status, 403);
  const { revision, data } = await (
    await handle(db, reader, { op: "join" }, "")
  ).json();
  assert.equal((await ask(reader, "versions")).status, 200);
  assert.equal((await ask(reader, "version", { revision: 1 })).status, 200);
  const args = { revision, reason: "测试" };
  data.projects[0].features[0].tasks[0].start = "2027-01-06";
  assert.equal(
    (
      await ask(reader, "publish", {
        ...args,
        data,
        planning: true,
        featureTree: true,
        dependencyTree: true,
        resources: true,
      })
    ).status,
    403,
  );
  assert.equal((await ask(reader, "snapshot", args)).status, 403);
  assert.equal((await ask(manager, "snapshot", args)).status, 200);
  assert.equal((await ask(manager, "snapshot", args)).status, 409);
});

test("手机成员的绑定身份只取登录会话，临时配对无权查看关联名单或代办进度", async (t) => {
  const db = connect();
  t.after(() => db.close());
  const owner = { id: "standalone-owner", name: "本地用户" },
    member = { id: "member-a", name: "小陈" };
  const join = await (await handle(db, owner, { op: "read" }, "")).json();
  assert.ok(join.me.manager);
  const state = await (await handle(db, member, { op: "join" }, "")).json();
  const task = state.data.projects[0].features[0].tasks[0];
  const bind = {
    op: "bind",
    group: "demo",
    person: task.owner,
    account: member.id,
    revision: state.revision,
  };
  const progress = {
    op: "progress",
    group: "demo",
    task: task.id,
    status: "active",
    revision: state.revision + 1,
  };
  for (const mode of ["read", "edit"]) {
    assert.equal(
      (await phoneRequest(db, mode, { op: "save", restorePlan: true })).status,
      403,
    );
    assert.equal((await phoneRequest(db, mode, bind)).status, 403);
    assert.equal((await phoneRequest(db, mode, progress)).status, 403);
    assert.equal((await phoneRequest(db, mode, { op: "accept" })).status, 403);
    assert.equal(
      (await (await phoneRequest(db, mode, { op: "read" })).json()).work,
      undefined,
    );
  }
  assert.equal((await phoneRequest(db, "member", bind, member)).status, 403);
  assert.equal((await handle(db, owner, bind, "")).status, 200);
  const ask = (args) => phoneRequest(db, "member", args, member);
  assert.equal(
    (await ask({ ...progress, revision: state.revision })).status,
    409,
  );
  assert.equal(
    (await ask({ ...progress, status: "blocked", note: "" })).status,
    400,
  );
  assert.equal((await ask({ ...progress, account: owner.id })).status, 400);
  const res = await ask(progress);
  assert.equal(res.status, 200);
  const saved = await res.json();
  assert.equal(saved.work.accounts, undefined);
  assert.equal(saved.work.person, task.owner);
  assert.equal(saved.work.progress[0].status, "active");
  assert.equal(saved.mobile, "member");
  assert.deepEqual(saved.data, state.data);
  assert.equal(
    (await ask({ op: "save", revision: saved.revision, data: saved.data }))
      .status,
    403,
  );
});

test("手机命令行入口能打开隔离库并到达地址校验，不监听非私网地址", async (t) => {
  const { mkdtempSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { spawnSync } = await import("node:child_process");
  const folder = mkdtempSync(join(tmpdir(), "sx-cli-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const result = spawnSync(
    process.execPath,
    ["--experimental-strip-types", "portable/mobile.mjs", "invalid"],
    {
      encoding: "utf8",
      timeout: 5000,
      env: {
        ...process.env,
        SHIXU_DB: join(folder, "test.sqlite"),
        SHIXU_AUTH: "local",
      },
    },
  );
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Error: 仅支持本地独立模式和私有 IPv4 地址/);
});
