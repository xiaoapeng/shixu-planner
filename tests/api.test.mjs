import test from "node:test";
import assert from "node:assert/strict";
import { connect } from "../portable/sqlite.mjs";
import { handle } from "../src/server/service.ts";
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
test("普通保存与撤销重做校验当前账号，兼容未发送账号的旧客户端", async (t) => {
  const { call } = await fixture(t);
  const { revision, data } = await call("join", {}, reader);
  const next = structuredClone(data);
  next.projects[0].name = "新名称";
  const save = (viewer, user = owner, version = revision) =>
    call(
      "save",
      { data: next, revision: version, viewer, action: "重做上次修改" },
      user,
    );
  for (const viewer of [reader.id, null, { id: owner.id }])
    assert.equal((await save(viewer)).status, 409);
  assert.equal((await save(reader.id, reader)).status, 403);
  assert.equal((await save(owner.id, owner, revision - 1)).status, 409);
  const current = await call("read");
  assert.equal(current.revision, revision);
  assert.deepEqual(current.data, data);
  assert.equal((await save(owner.id)).status, 200);
  assert.equal(
    (await call("save", { data, revision: revision + 1 })).status,
    200,
  );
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
test("管理员密码最短 9 位，初始化与再次验证使用同一限制", async (t) => {
  const { call } = await fixture(t);
  const password = crypto.randomUUID().slice(0, 9);
  for (const invalid of [password.slice(1), password.repeat(15), 123456789]) {
    assert.equal((await call("unlock", { password: invalid })).status, 400);
  }
  assert.equal((await call("unlock", { password }, reader)).status, 403);
  assert.ok((await call("unlock", { password })).session);
  assert.ok((await call("unlock", { password })).session);
});
test("拖动阶段和里程碑保存时校验权限、日期和版本", async (t) => {
  const { call, plan } = await fixture(t);
  const { revision } = await call("join", {}, reader);
  const data = structuredClone(plan.data);
  const { phases, marks } = data.projects[0];
  phases[1].date = "2027-01-10";
  marks[0].date = "2027-01-09";
  const save = (user) => call("save", { data, revision }, user);
  assert.equal((await save(reader)).status, 403);
  for (const [entry, date] of [
    [phases[1], phases[0].date],
    [phases[1], "2027-01-30"],
    [marks[0], "2027-02-30"],
  ]) {
    const old = entry.date;
    entry.date = date;
    assert.equal((await save(owner)).status, 400);
    entry.date = old;
  }
  assert.equal((await save(owner)).status, 200);
  assert.equal((await save(owner)).status, 409);
  const saved = await call("read");
  assert.equal(saved.revision, revision + 1);
  assert.deepEqual(saved.data, data);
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
test("逐日投入支持预演、报表、版本和权限校验，错误时整批回滚", async (t) => {
  const { call } = await fixture(t);
  const { revision } = await call("join", {}, reader);
  const args = (value) => ({
    revision,
    ops: [{ op: "set", path: [...path.slice(0, -1), "profile"], value }],
  });
  const body = args([0.25, 0, 0.75]);
  const preview = await call("preview", body);
  assert.equal(preview.status, 200);
  const result = preview.projects[0].features[0].tasks[0];
  assert.equal(result.end, "2027-01-11");
  assert.equal(result.workdays, 5);
  assert.equal(result.span, 6);
  assert.equal((await call("batch", body, reader)).status, 403);
  for (const bad of [[-0.1], [1.2], [0.001], ["1"], "0.2"]) {
    assert.equal((await call("batch", args(bad))).status, 400);
  }
  assert.equal((await call("read")).revision, revision);
  assert.equal((await call("batch", body)).status, 200);
  assert.equal((await call("batch", body)).status, 409);
  const report = await call("report", {
    owner: "p0",
    from: "2027-01-04",
    to: "2027-01-11",
  });
  assert.deepEqual(
    report.loads.map((x) => x[3]),
    [0.25, 0, 0.75, 1, 1, 1],
  );
  assert.deepEqual(report.projects[0].features[0].tasks[0], result);
});

test("协调多个项目不能借本项目权限写入其他项目，过期版本和错误曲线整批拒绝", async (t) => {
  const { call, plan } = await fixture(t);
  const { session } = await call("unlock", { password: crypto.randomUUID() });
  const joined = await call("join", {}, reader);
  const { revision } = await call(
    "grant",
    {
      id: reader.id,
      projects: ["alpha"],
      revision: joined.revision,
    },
    owner,
    session,
  );
  const data = structuredClone(plan.data);
  data.projects[0].features[0].tasks[1].profile = [null, null, null, 0];
  const other = data.projects[1].features[0].tasks[0];
  other.profile = [0.2, 0.25];
  assert.equal((await call("save", { revision, data }, reader)).status, 403);
  other.profile = [null, 2];
  assert.equal((await call("save", { revision, data })).status, 400);
  assert.deepEqual((await call("read")).data, plan.data);
  delete other.profile;
  assert.equal((await call("save", { revision, data }, reader)).status, 200);
  other.profile = [0.2, 0.25];
  assert.equal((await call("save", { revision, data })).status, 409);
  assert.deepEqual(
    (await call("read")).data.projects[1],
    plan.data.projects[1],
  );
});

test("手填基线兼容旧数据，实际完成支持保存、预览和撤回，拒绝越权、过期、非法日期和未来完工", async (t) => {
  const { call } = await fixture(t);
  const { data, revision } = await call("join", {}, reader);
  const task = data.projects[0].features[0].tasks[0];
  Object.assign(task, {
    start: "2020-01-06",
    baseline: "2020-01-10",
    actual: "2020-01-13",
  });
  assert.equal((await call("save", { data, revision }, reader)).status, 403);
  for (const [field, value] of [
    ["actual", "2099-12-31"],
    ["actual", "2020-02-30"],
    ["baseline", "bad"],
    ["baseline", 42],
    ["start", ""],
  ]) {
    const bad = structuredClone(data);
    bad.projects[0].features[0].tasks[0][field] = value;
    assert.equal((await call("save", { data: bad, revision })).status, 400);
  }
  assert.equal((await call("save", { revision, data })).status, 409);
  const saved = await call("save", {
    group: "demo",
    restorePlan: true,
    data,
    revision,
  });
  assert.equal(saved.status, 200);
  assert.equal((await call("save", { data, revision })).status, 409);
  const report = await call("report", { project: "alpha" });
  const a = report.projects[0].features[0].tasks[0];
  assert.equal(a.actual, task.actual);
  assert.equal(a.baseline, "");
  assert.equal(a.delta, null);
  const remove = (k) => ({ op: "remove", path: [...path.slice(0, -1), k] });
  assert.equal(
    (
      await call("batch", {
        ops: [remove("baseline")],
        revision: saved.revision,
      })
    ).status,
    409,
  );
  const reset = await call("batch", {
    ops: [remove("actual")],
    revision: saved.revision,
  });
  assert.equal(reset.status, 200);
  const preview = await call("preview", {
    ops: [{ ...remove("actual"), op: "set", value: task.actual }],
  });
  assert.equal(preview.projects[0].features[0].tasks[0].actual, task.actual);
  const current = (await call("read")).data.projects[0].features[0].tasks[0];
  assert.equal(current.actual, undefined);
  assert.equal(current.baseline, task.baseline);
});

test("L2 和 L3 文字描述可新增、搜索所需读取、清空，受版本、授权和长度限制", async (t) => {
  const { call } = await fixture(t);
  const { revision } = await call("join", {}, reader);
  const ops = [3, 5].map((n) => ({
    op: "set",
    path: [...path.slice(0, n + 1), "description"],
    value: "说明\n验收要求 <文本>",
  }));
  const args = { revision, ops };
  assert.equal((await call("batch", args, reader)).status, 403);
  for (const value of [123, "长".repeat(10001)])
    for (const op of ops)
      assert.equal(
        (await call("batch", { revision, ops: [{ ...op, value }] })).status,
        400,
      );
  const saved = await call("batch", args);
  assert.equal(saved.status, 200);
  assert.equal((await call("batch", args)).status, 409);
  const f = (await call("report", { project: "alpha" })).projects[0]
    .features[0];
  assert.equal(f.description, ops[0].value);
  assert.equal(f.tasks[0].description, ops[1].value);
  assert.equal(
    (
      await call("batch", {
        revision: saved.revision,
        ops: ops.map((o) => ({ op: "remove", path: o.path })),
      })
    ).status,
    200,
  );
});
test("通知后检查同版本也要确认组成员身份，切换账号不能沿用上一人的界面", async (t) => {
  const { call, plan } = await fixture(t);
  const poll = { revision: plan.revision, admin: false, setup: false };
  assert.equal((await call("poll", poll, reader)).status, 403);
  const joined = await call("join", {}, reader);
  const response = await call(
    "poll",
    {
      ...poll,
      revision: joined.revision,
      viewer: owner.id,
    },
    reader,
  );
  assert.equal(response.me.id, reader.id);
  assert.equal(response.me.manager, false);
});

test("项目阶段前置保存、旧端保护、非法节点、越权与版本检查", async (t) => {
  const { call } = await fixture(t);
  const { revision, data } = await call("join", {}, reader);
  const next = structuredClone(data);
  const project = next.projects[0],
    task = project.features[0].tasks[0];
  const opts = {
    revision,
    data: next,
    planning: true,
    dependencyTree: true,
    phaseDependencies: true,
  };
  task.predecessors = [{ id: project.phases[0].id, type: "SS", lag: 0 }];
  assert.equal((await call("save", opts, reader)).status, 403);
  assert.equal(
    (await call("save", { ...opts, phaseDependencies: false })).status,
    400,
  );
  const saved = await call("save", opts);
  assert.equal(saved.status, 200);
  assert.equal(saved.phaseDependencies, true);
  const priorTab = { dependencyTree: true, workSummary: true };
  assert.equal((await call("read", priorTab)).status, 409);
  assert.equal(
    (await call("read", { ...priorTab, phaseDependencies: true })).status,
    200,
  );
  assert.equal((await call("save", opts)).status, 409);
  opts.revision = saved.revision;
  assert.equal(
    (await call("save", { ...opts, data, phaseDependencies: false })).status,
    409,
  );
  task.predecessors[0].type = "FS";
  task.predecessors[0].gate = "release";
  assert.match(
    (await call("save", { ...opts, dualDelivery: true })).error,
    /阶段.*准出/,
  );
  delete task.predecessors[0].gate;
  project.phases.shift();
  assert.match((await call("save", opts)).error, /解除依赖/);
  assert.equal((await call("read")).revision, saved.revision);
  assert.equal((await call("save", { ...opts, data })).status, 200);
});
test("阶段截止校验类型、阶段编号、跨项目权限与版本，允许同阶段 SS", async (t) => {
  const { call } = await fixture(t);
  const { session } = await call("unlock", { password: crypto.randomUUID() });
  const joined = await call("join", {}, reader);
  const { revision, data } = await call(
    "grant",
    {
      revision: joined.revision,
      id: reader.id,
      projects: ["alpha"],
    },
    owner,
    session,
  );
  const [alpha, beta] = data.projects;
  const task = alpha.features[0].tasks[0];
  const id = beta.phases[0].id;
  const opts = {
    data,
    revision,
    planning: true,
    dependencyTree: true,
    phaseDependencies: true,
    phaseDeadlines: true,
  };
  for (const invalid of [
    null,
    "betas0",
    {},
    { id },
    { id, advance: "1" },
    { id, advance: 1.5 },
    { id, advance: -1 },
    { id, advance: 366 },
    { id, advance: 1, lag: 2 },
    { id: "", advance: 0 },
  ]) {
    task.phaseDeadline = invalid;
    const rejected = await call("save", opts);
    assert.equal(rejected.status, 400);
    assert.match(rejected.error, /阶段截止/);
  }
  for (const source of ["missing", task.id, beta.id, beta.marks[0].id]) {
    task.phaseDeadline = { id: source, advance: 0 };
    assert.equal((await call("save", opts)).status, 400);
  }
  const early = structuredClone(data);
  const source = early.projects[1];
  source.from = source.to = "2000-01-03";
  source.phases = [{ ...source.phases[0], date: source.from }];
  early.projects[0].features[0].tasks[0].phaseDeadline = { id, advance: 2 };
  const outOfRange = await call("save", { ...opts, data: early });
  assert.equal(outOfRange.status, 400);
  assert.match(outOfRange.error, /阶段截止.*日期范围/);
  task.phaseDeadline = { id, advance: 0 };
  task.predecessors = [{ id, type: "SS", lag: 0 }];
  beta.features[0].phaseDeadline = { id, advance: 365 };
  assert.equal((await call("save", opts, reader)).status, 403);
  delete beta.features[0].phaseDeadline;
  alpha.features[0].phaseDeadline = { id, advance: 365 };
  assert.equal(
    (await call("save", { ...opts, phaseDeadlines: false })).status,
    400,
  );
  const conflict = await call("save", opts, reader);
  assert.equal(conflict.status, 400);
  assert.match(conflict.error, /账号体系设计.*最早开工.*最晚交付/);
  alpha.features[0].phaseDeadline = { id, advance: 1 };
  const saved = await call("save", opts, reader);
  assert.equal(saved.status, 200, saved.error);
  assert.equal(saved.phaseDeadlines, true);
  assert.deepEqual(saved.data, data);
  assert.equal((await call("save", opts)).status, 409);
  delete task.predecessors;
  beta.phases.shift();
  assert.equal(
    (await call("save", { ...opts, revision: saved.revision })).status,
    400,
  );
  assert.deepEqual((await call("read")).data, saved.data);
});

test("阶段截止保护旧端与预演，根节点、汇总和叶子支持批量操作与历史恢复", async (t) => {
  const { call, plan } = await fixture(t);
  const caps = {
    planning: true,
    dependencyTree: true,
    featureTree: true,
    phaseDependencies: true,
    phaseDeadlines: true,
  };
  const id = "alphas0";
  const alpha = ["projects", "alpha"];
  const feature = [...alpha, "features", "a"];
  const paths = [
    [...feature, "phaseDeadline"],
    [...feature, "tasks", "at0", "phaseDeadline"],
    [...alpha, "rootTasks", "root", "phaseDeadline"],
  ];
  const add = [
    {
      op: "append",
      path: [...alpha, "rootTasks"],
      value: {
        id: "root",
        name: "根执行项",
        owner: "p1",
        days: 1,
        rate: 1,
        start: "",
      },
    },
    ...paths.map((path, advance) => ({
      op: "set",
      path,
      value: { id, advance },
    })),
  ];
  const args = { ...caps, revision: plan.revision, ops: add };
  const original = structuredClone(add);
  for (const op of ["preview", "batch"]) {
    for (const type of ["FS", "FF"]) {
      const blocked = await call(op, {
        ...args,
        ops: [
          ...add,
          {
            op: "set",
            path: [...alpha, "rootTasks", "root", "predecessors"],
            value: [{ id, type, lag: 0 }],
          },
        ],
      });
      assert.equal(blocked.status, 400, blocked.error);
      assert.deepEqual(add, original, "预演和批量操作不能改写调用方的输入");
      assert.match(
        blocked.error,
        type === "FS" ? /根执行项.*最早开工/ : /根执行项.*最早完成/,
      );
    }
  }
  assert.equal((await call("preview", args)).status, 200);
  assert.equal((await call("read")).revision, plan.revision);
  const saved = await call("batch", args);
  assert.equal(saved.status, 200, saved.error);
  const { revision } = saved;
  const latest = await call("read");
  assert.deepEqual(latest.data.projects[0].rootTasks[0].phaseDeadline, {
    id,
    advance: 2,
  });
  const legacy = { ...caps, phaseDeadlines: undefined, workSummary: true };
  assert.equal((await call("read", legacy)).status, 409);
  assert.equal(
    (await call("poll", { ...legacy, revision: plan.revision })).status,
    409,
  );
  for (const op of ["save", "preview", "publish"]) {
    const result = await call(op, { ...legacy, revision, data: plan.data });
    assert.equal(result.status, 409);
    assert.match(result.error, /阶段截止/);
  }
  const remove = paths.map((path) => ({ op: "remove", path }));
  assert.equal(
    (await call("batch", { ...legacy, revision, ops: remove })).status,
    409,
  );
  const cleared = await call("batch", { ...caps, revision, ops: remove });
  assert.equal(cleared.status, 200, cleared.error);
  const snapshot = await call("version", { revision });
  assert.deepEqual(snapshot.data, latest.data);
  assert.deepEqual(
    (await call("version", { revision, project: "alpha" })).data.projects[0],
    latest.data.projects[0],
  );
  const restored = await call("save", {
    ...caps,
    revision: cleared.revision,
    data: snapshot.data,
    restorePlan: true,
  });
  assert.equal(restored.status, 200, restored.error);
  assert.deepEqual(restored.data, latest.data);
  assert.deepEqual((await call("version", { revision })).data, snapshot.data);
});
