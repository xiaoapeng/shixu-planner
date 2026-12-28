import test from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  rmSync,
  readdirSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connect } from "../portable/sqlite.mjs";
import { handle } from "../src/server/service.ts";
import { factorySummary, resetFactory } from "../portable/factory.mjs";

const owner = { id: "standalone-owner", name: "admin" };
async function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), "sx-reset-"));
  const file = join(dir, "isolated.sqlite");
  const db = connect(file);
  t.after(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const pw = crypto.randomUUID();
  const login = await handle(db, owner, { op: "unlock", password: pw }, "");
  const session = login.headers.get("set-cookie").split(";")[0].slice(3);
  await handle(db, owner, { op: "list" }, "");
  await handle(
    db,
    owner,
    { op: "mint", name: "临时", scope: "write", days: 1 },
    session,
  );
  await handle(
    db,
    owner,
    { op: "invite", group: "demo", revision: 1 },
    session,
    "",
    true,
  );
  const form = {
    password: pw,
    confirm: "恢复出厂设置",
    version: factorySummary(db, session).version,
  };
  return { dir, db, file, session, form };
}
test("恢复出厂拒绝无权、错误密码、异常参数、旧版本和备份失败，原库不变", async (t) => {
  const { dir, db, session, form } = await fixture(t);
  assert.throws(() => factorySummary(db, ""), { status: 403 });
  await assert.rejects(resetFactory(db, "bad", form), { status: 403 });
  await assert.rejects(resetFactory(db, session, { ...form, confirm: "" }), {
    status: 400,
  });
  await assert.rejects(
    resetFactory(db, session, { ...form, password: crypto.randomUUID() }),
    { status: 403 },
  );
  await db.write("UPDATE teams SET revision=revision+1");
  await assert.rejects(resetFactory(db, session, form), { status: 409 });
  writeFileSync(join(dir, "factory-backups"), "block");
  await assert.rejects(
    resetFactory(db, session, {
      ...form,
      version: factorySummary(db, session).version,
    }),
  );
  assert.equal(factorySummary(db, session).groups, 1);
  assert.ok(await db.one("SELECT id FROM security WHERE id='password'"));
});
test("出厂备份可读，所有业务记录、凭据被清除，旧请求不能写回", async (t) => {
  const { dir, db, session, form, file } = await fixture(t);
  const event = {
    project: "alpha",
    task: "at1",
    person: "p2",
    title: "实际投入",
    at: 123,
    by: "甲",
    action: "登记",
    stage: "development",
    days: 0,
    day: "2026-01-01",
  };
  await db.write(
    "UPDATE teams SET work_delta=?,revision=revision+1 WHERE id='demo'",
    JSON.stringify({ append: [{ ...event, archived: true }, event] }),
  );
  form.version = factorySummary(db, session).version;
  const ledger = "SELECT * FROM work_events ORDER BY team,seq";
  const before = await db.all(ledger);
  assert.equal(before.length, 2);
  const other = connect(file);
  t.after(() => other.close());
  const pending = other.scoped();
  await resetFactory(db, session, form);
  for (const table of [
    "teams",
    "first_baselines",
    "plan_versions",
    "work_events",
    "work_heads",
    "work_identities",
  ])
    assert.equal((await db.one("SELECT count(*) n FROM " + table)).n, 0);
  assert.deepEqual(
    (await db.all("SELECT id FROM security ORDER BY id")).map((r) => r.id),
    ["database-instance", "site-generation"],
  );
  assert.equal(
    (await db.one("SELECT value FROM security WHERE id='database-instance'"))
      .value,
    db.instanceId,
  );
  assert.throws(() => factorySummary(db, session));
  await assert.rejects(
    pending.write("INSERT INTO security VALUES ('test','test',0)"),
  );
  assert.throws(() => pending.transaction(() => {}));
  const folder = join(dir, "factory-backups");
  const path = join(
    folder,
    readdirSync(folder).find((f) => f.endsWith(".sqlite")),
  );
  assert.equal(statSync(path).mode & 0o077, 0);
  const saved = connect(path);
  try {
    assert.equal(saved.instanceId, db.instanceId);
    assert.ok(await saved.one("SELECT id FROM security WHERE id='password'"));
    assert.ok(await saved.one("SELECT id FROM security WHERE id LIKE 'pat-%'"));
    assert.ok(await saved.one("SELECT team FROM plan_versions"));
    assert.deepEqual(await saved.all(ledger), before);
    assert.ok(await saved.one("SELECT id FROM teams"));
  } finally {
    saved.close();
  }
});

test("旧库管理员沿用原密码和成员 ID，匿名、本机身份头、旧管理员 Cookie 均不能登录，跨站请求及旧会话被拒绝", async (t) => {
  const { db, session, form } = await fixture(t);
  const { makeServer } = await import("../portable/server.mjs");
  const server = makeServer(db);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const origin = "http://127.0.0.1:" + server.address().port;
  const request = (path, body, cookie = "", source = origin) =>
    fetch(origin + path, {
      redirect: "manual",
      method: "POST",
      headers: {
        "x-shixu": "1",
        "x-employee-id": owner.id,
        origin: source,
        cookie,
      },
      body,
    });
  const read = (cookie) =>
    request("/api/plan", JSON.stringify({ op: "read" }), cookie);
  assert.equal((await read("sx=" + session)).status, 401);
  const auth = new URLSearchParams({
    name: "admin",
    mode: "login",
    password: form.password,
  });
  assert.equal(
    (await request("/member", auth, "", "https://example.org")).status,
    403,
  );
  const res = await request("/member", auth);
  assert.equal(res.status, 303);
  const cookie = res.headers.getSetCookie()[0].split(";")[0];
  const state = await (await read(cookie)).json();
  assert.equal(state.me.id, owner.id);
  assert.equal(state.me.name, "admin");
  assert.equal(state.admin, true);
  const logout = new URLSearchParams({ mode: "logout" });
  assert.equal(
    (await request("/member", logout, cookie, "https://example.org")).status,
    403,
  );
  assert.equal((await read(cookie)).status, 200);
  assert.equal((await request("/member", logout, cookie)).status, 303);
  assert.equal((await read(cookie)).status, 401);
});
test("两端同时首次设置仅允许一个成功，admin 不得注册为受邀账号", async (t) => {
  const { makeServer } = await import("../portable/server.mjs");
  const db = connect();
  const server = makeServer(db);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => {
    server.close();
    db.close();
  });
  const origin = "http://127.0.0.1:" + server.address().port;
  const submit = (password, mode = "setup") =>
    fetch(origin + "/member", {
      redirect: "manual",
      method: "POST",
      headers: { origin },
      body: new URLSearchParams({
        mode,
        name: "admin",
        password,
        repeat: password,
      }),
    });
  const attempts = await Promise.all([
    submit(crypto.randomUUID()),
    submit(crypto.randomUUID()),
  ]);
  assert.equal(attempts.filter((r) => r.status === 303).length, 1);
  assert.match(
    await (await submit(crypto.randomUUID(), "register")).text(),
    /保留账号/,
  );
});
