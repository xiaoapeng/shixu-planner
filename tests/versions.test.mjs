import test from "node:test";
import assert from "node:assert/strict";
import { connect } from "../portable/sqlite.mjs";
import { handle } from "../src/server/service.ts";

const owner = { id: "owner", name: "甲" };
const other = { id: "other", name: "乙" };
const flags = { planning: true, featureTree: true };
// Import archived manual dates through the supported legacy restore path.
const restore = { ...flags, group: "demo", restorePlan: true };
const path = ["projects", "alpha", "features", "a", "tasks", "at0"];
const set = (key, value, target = path) => ({
  op: "set",
  path: [...target, key],
  value,
});
const first = (data) => data.projects[0].features[0].tasks[0];
async function fixture(t) {
  t.mock.timers.enable({
    apis: ["Date"],
    now: Date.parse("2027-01-05T01:00:00Z"),
  });
  const db = connect();
  t.after(() => db.close());
  async function call(op, args = {}, user = owner, session = "", pat = "") {
    const response = await handle(db, user, { op, ...args }, session, pat);
    return {
      ...(await response.json()),
      status: response.status,
      session: response.headers.get("set-cookie")?.split(";")[0].slice(3),
    };
  }
  const plan = await call("read");
  return { db, call, plan };
}

test("保存、发布和评审核对页面账号，拒绝时保留原版本和历史", async (t) => {
  const { call, plan } = await fixture(t);
  const before = await call("versions");
  for (const op of ["snapshot", "publish", "save"]) {
    const body = {
      ...flags,
      revision: plan.revision,
      reason: "评审",
      action: "保存",
      ...(op === "snapshot" ? {} : { data: plan.data }),
    };
    for (const viewer of [other.id, null, {}])
      assert.equal((await call(op, { ...body, viewer })).status, 409, op);
    for (const writeId of [null, "", "不是请求编号", {}])
      assert.equal(
        (await call(op, { ...body, viewer: owner.id, writeId })).status,
        400,
        op,
      );
    assert.equal(
      (await call(op, { ...body, writeId: crypto.randomUUID() })).status,
      400,
    );
  }
  assert.deepEqual(await call("read"), plan);
  assert.deepEqual(await call("versions"), before);
});

test("提交编号仅供当前版本的实际写入账号核对，不进入公开历史和计划快照", async (t) => {
  const { call } = await fixture(t);
  const sameName = { ...other, name: owner.name };
  let current = await call("join", {}, sameName);
  for (const op of ["save", "publish", "snapshot"]) {
    const writeId = crypto.randomUUID();
    const data = current.data;
    first(data).start = "2027-01-06";
    if (op === "publish") first(data).profile = [1, 0];
    current = await call(op, {
      ...flags,
      revision: current.revision,
      viewer: owner.id,
      writeId,
      action: "计划",
      reason: "评审",
      ...(op === "snapshot" ? {} : { data }),
    });
    assert.equal(current.status, 200, current.error);
    assert.equal(current.confirmedWrite, writeId);
    assert.equal((await call("read")).confirmedWrite, writeId);
    assert.equal(
      (await call("poll", { revision: current.revision - 1 })).confirmedWrite,
      writeId,
    );
    assert.ok(
      !JSON.stringify(await call("read", {}, sameName)).includes(writeId),
    );
    assert.ok(!JSON.stringify(current.history).includes(writeId));
    assert.ok(!JSON.stringify(await call("versions")).includes(writeId));
    assert.ok(
      !JSON.stringify(
        await call("version", { revision: current.revision }),
      ).includes(writeId),
    );
  }
  const legacy = await call("snapshot", {
    revision: current.revision,
    reason: "旧客户端",
  });
  assert.equal(legacy.status, 200);
  assert.equal((await call("read")).confirmedWrite, undefined);
});

test("初始计划、评审、全量与批量调整原子留存，历史数据不含成员、撤销授权或凭据", async (t) => {
  const { plan, call, db } = await fixture(t);
  assert.equal(plan.planning, true);
  assert.equal((await call("versions", {}, other)).status, 403);
  assert.equal((await call("version", { revision: 1 }, other)).status, 403);
  const { revision } = await call("join", {}, other);
  const review = { revision, reason: "评审一" };
  assert.equal((await call("snapshot", review, other)).status, 403);
  for (const reason of ["   ", true, "x".repeat(101)]) {
    assert.equal((await call("snapshot", { revision, reason })).status, 400);
  }
  const result = await call("snapshot", review);
  assert.equal(result.revision, 3);
  assert.deepEqual(result.data, plan.data);
  assert.equal((await call("snapshot", review)).status, 409);
  const data = result.data;
  data.calendar["2027-01-18"] = false;
  first(data).start = "2027-01-07";
  const saved = await call("save", { data, revision: 3, action: "设立承诺" });
  assert.equal(saved.revision, 4);
  const ops = [set("start", "2027-01-08")];
  assert.equal((await call("preview", { ops })).status, 200);
  assert.equal(
    (await call("batch", { revision: 4, action: "修正", ops })).revision,
    5,
  );
  const { versions } = await call("versions", {}, other);
  assert.deepEqual(
    versions.map((v) => v.revision),
    [5, 4, 3, 1],
  );
  assert.deepEqual(
    versions.slice(0, 3).map((v) => v.reason),
    ["修正", "设立承诺", "评审一"],
  );
  assert.ok(versions.every((v) => v.by === owner.name && v.at > 0));
  assert.deepEqual(
    (await call("version", { revision: 1 }, other)).data,
    plan.data,
  );
  assert.deepEqual((await call("version", { revision: 4 })).data, data);
  assert.equal((await call("version", { revision: 2 })).status, 404);
  assert.equal((await call("version", { revision: "3" })).status, 400);
  const rows = await db.all("SELECT * FROM plan_versions");
  assert.deepEqual(Object.keys(rows[0]).sort(), [
    "at",
    "by",
    "data",
    "reason",
    "revision",
    "team",
  ]);
  assert.equal(rows.length, 4);
  await db.write(
    "CREATE TRIGGER fail_version BEFORE INSERT ON plan_versions BEGIN SELECT RAISE(ABORT,'test'); END",
  );
  assert.equal(
    (await call("snapshot", { ...review, revision: 5 })).status,
    500,
  );
  assert.equal((await call("read")).revision, 5);
});

test("旧双层请求不能以整组或整节点替换抹掉描述、交付记录或逐日投入", async (t) => {
  const { call, plan } = await fixture(t);
  const fields = [
    ["description", "汇总说明", true],
    ["description", "任务说明"],
    ["baseline", "2027-01-08"],
    ["actual", "2027-01-05"],
    ["profile", [0.5, 0, null]],
  ];
  let revision = plan.revision;
  for (const [key, value, summary] of fields) {
    const data = structuredClone(plan.data);
    const f = data.projects[0].features[0];
    (summary ? f : first(data))[key] = value;
    const saved = await call("save", { ...restore, data, revision });
    assert.equal(saved.status, 200);
    revision = saved.revision;
    const legacy = structuredClone(plan.data);
    first(legacy).name = "仅改名";
    assert.equal(
      (await call("save", { data: legacy, revision })).status,
      409,
      key,
    );
    const old = legacy.projects[0].features[0];
    const target = summary ? path.slice(0, 4) : path;
    for (const op of [
      { op: "set", path: target, value: summary ? old : first(legacy) },
      { op: "remove", path: target },
      { op: "set", path: ["projects"], value: legacy.projects },
    ]) {
      const request = { revision, ops: [op] };
      assert.equal((await call("preview", request)).status, 409);
      assert.equal((await call("batch", request)).status, 409);
    }
    const current = await call("read");
    assert.equal(current.revision, revision);
    assert.deepEqual(current.data, data);
    assert.equal((await call("versions")).versions.length, revision);
    const changed = await call("batch", {
      revision,
      ops: [
        set("name", "兼容改名"),
        {
          op: "remove",
          path: ["projects", "alpha", "phases", data.projects[0].phases[0].id],
        },
      ],
    });
    assert.equal(changed.status, 200);
    const after = (await call("read")).data;
    assert.deepEqual(
      (summary ? after.projects[0].features[0] : first(after))[key],
      value,
    );
    revision = changed.revision;
  }
  const clear = await call("save", {
    featureTree: true,
    revision,
    data: plan.data,
  });
  assert.equal(clear.status, 200);
  assert.equal(
    (await call("save", { revision: clear.revision, data: plan.data })).status,
    200,
  );
});

test("版本按游标翻页，跳过授权版本，首次承诺不随分页截断，不重扫历史 JSON", async (t) => {
  const { call, db, plan } = await fixture(t);
  const { revision } = await call("join", {}, other);
  first(plan.data).baseline = "2027-01-12";
  const saved = await call("save", { ...restore, data: plan.data, revision });
  assert.equal(saved.revision, 3);
  await call("snapshot", { revision: 3, reason: "评审" });
  await call("batch", {
    ...flags,
    revision: 4,
    ops: [set("start", "2027-01-13")],
  });
  for (const limit of [1, 201, "10", null, 2.1])
    assert.equal((await call("versions", { limit })).status, 400);
  for (const beforeRevision of [0, -1, 1.2, "3", null])
    assert.equal((await call("versions", { beforeRevision })).status, 400);
  const sql = [];
  const all = db.all;
  db.all = (statement, ...args) => {
    sql.push(statement);
    return all(statement, ...args);
  };
  const page = await call("versions", { limit: 2 });
  assert.deepEqual(
    page.versions.map((x) => x.revision),
    [5, 4],
  );
  assert.equal(page.hasMore, true);
  await call("snapshot", { revision: 5, reason: "分页期间新增版本" });
  const older = await call("versions", { limit: 2, beforeRevision: 4 });
  assert.deepEqual(
    older.versions.map((x) => x.revision),
    [3, 1],
  );
  assert.equal(older.hasMore, false);
  assert.deepEqual(
    (await call("versions", { beforeRevision: 1 })).versions,
    [],
  );
  assert.deepEqual(page.firstBaselines, { at0: "2027-01-12" });
  assert.deepEqual(older.firstBaselines, page.firstBaselines);
  assert.equal((await call("versions")).versions.length, 5);
  assert.ok(sql.every((s) => !/json_tree|json_each|\bdata\b/i.test(s)));
});

test("首次基线索引写入失败时，计划、版本与历史一起回滚", async (t) => {
  const { call, db, plan } = await fixture(t);
  await db.write(
    "CREATE TRIGGER fail_baseline BEFORE INSERT ON first_baselines BEGIN SELECT RAISE(ABORT, 'test'); END",
  );
  const data = structuredClone(plan.data);
  first(data).baseline = "2027-01-07";
  assert.equal(
    (await call("save", { ...restore, revision: 1, data })).status,
    500,
  );
  assert.deepEqual(await call("read"), plan);
  assert.equal((await call("versions")).versions.length, 1);
});

test("技能、前置和里程碑支持批处理，拒绝旧客户端覆盖、非法引用和循环", async (t) => {
  const { call, plan } = await fixture(t);
  const skills = [{ name: "后端", level: 4 }];
  const ops = [
    set("skills", skills, ["people", "p0"]),
    set("skills", skills),
    set("milestoneId", "alpham1"),
    set("predecessors", [{ id: "at1", lag: 2 }]),
    set("locked", true),
    set("freezeUntil", "2027-01-05", ["projects", "alpha"]),
  ];
  const preview = await call("preview", { ...flags, ops });
  assert.equal(preview.status, 200);
  assert.equal(preview.projects[0].freezeUntil, "2027-01-05");
  assert.equal(
    (await call("batch", { ...flags, revision: 1, ops })).revision,
    2,
  );
  const saved = await call("read");
  assert.deepEqual(saved.data.people[0].skills, skills);
  assert.deepEqual(first(saved.data).skills, skills);
  assert.equal(
    (await call("save", { revision: 2, data: plan.data })).status,
    409,
  );
  assert.equal(
    (await call("batch", { revision: 2, ops: [set("name", "任务")] })).status,
    409,
  );
  const later = [...path.slice(0, -1), "at1"];
  for (const bad of [
    set("locked", "true"),
    set("freezeUntil", "2027-02-29", ["projects", "alpha"]),
    set("milestoneId", "betam0"),
    set("skills", [{ name: "后端", level: 6 }]),
    set("skills", [...skills, ...skills], ["people", "p0"]),
    set("predecessors", [{ id: "at0", lag: 0 }], later),
    ...["a", "at0", "et0", "missing"].map((id) =>
      set("predecessors", [{ id, lag: 0 }]),
    ),
    set("predecessors", [{ id: "at1", lag: 366 }]),
    set("predecessors", [
      { id: "at1", lag: 0 },
      { id: "at1", lag: 1 },
    ]),
  ]) {
    for (const op of ["preview", "batch"])
      assert.equal(
        (await call(op, { ...flags, revision: 2, ops: [bad] })).status,
        400,
        JSON.stringify(bad),
      );
  }
  assert.deepEqual((await call("read")).data, saved.data);
});

test("锁和冻结限制覆盖手动、日历、删除、换人、解锁同批改期，允许解锁后另存及冻结后调整", async (t) => {
  const { call, plan } = await fixture(t);
  const data = plan.data;
  first(data).locked = true;
  data.projects[0].freezeUntil = "2027-01-05";
  const locked = await call("save", { ...flags, revision: 1, data });
  assert.equal(locked.status, 200);
  const batch = (ops, revision = 2, op = "batch") =>
    call(op, { ...flags, ops, revision });
  for (const ops of [
    [set("locked", false), set("start", "2027-01-11")],
    [set("profile", [null, null, 0])],
    [set("2027-01-06", false, ["calendar"])],
    [{ op: "remove", path }],
  ]) {
    assert.equal((await batch(ops, 2, "preview")).status, 400);
    assert.equal((await batch(ops)).status, 400);
  }
  assert.equal((await batch([set("locked", false)])).revision, 3);
  for (const ops of [
    [set("owner", "p6")],
    [set("2027-01-05", false, ["calendar"])],
    [
      set("freezeUntil", "2027-01-04", ["projects", "alpha"]),
      set("profile", [1, 0]),
    ],
    [set("start", "2027-01-04", [...path.slice(0, -1), "at1"])],
  ])
    assert.equal((await batch(ops, 3)).status, 400);
  assert.equal((await batch([set("profile", [1, 1, 0])], 3)).revision, 4);
});

test("发布按项目鉴权，保护历史投入、锁定和完成项，版本冲突或越权不留快照", async (t) => {
  const { call, plan } = await fixture(t);
  const { session } = await call("unlock", { password: crypto.randomUUID() });
  const joined = await call("join", {}, other);
  const { revision } = await call(
    "grant",
    { id: other.id, projects: ["alpha"], revision: joined.revision },
    owner,
    session,
  );
  const data = plan.data;
  const tasks = data.projects[0].features[0].tasks;
  tasks[1].locked = true;
  Object.assign(tasks[2], { start: "2027-01-04", actual: "2027-01-05" });
  tasks[3].predecessors = [{ id: "at0", lag: 0 }];
  const saved = await call("save", { ...flags, data, revision });
  assert.equal(saved.status, 200);
  const args = {
    ...flags,
    revision: saved.revision,
    reason: "协调方案",
    data: saved.data,
  };
  const publish = (args) => call("publish", args, other);
  for (const bad of [
    (d) => (first(d).profile = [0]),
    (d) => (first(d).profile = [1, ...Array(14).fill(0)]),
    (d) => (first(d).days = 3),
    (d) => (d.projects[0].features[0].tasks[1].profile = [0]),
    (d) => (d.projects[0].features[0].tasks[2].profile = [1, 0]),
  ]) {
    const data = structuredClone(saved.data);
    bad(data);
    assert.equal((await publish({ ...args, data })).status, 400, String(bad));
  }
  first(saved.data).profile = [1, 0];
  const outside = structuredClone(saved.data);
  outside.projects[1].features[0].tasks[0].profile = [0];
  assert.equal((await publish({ ...args, data: outside })).status, 403);
  assert.equal((await publish({ ...args, reason: "" })).status, 400);
  assert.equal((await publish({ ...args, planning: false })).status, 409);
  assert.equal(
    (
      await call(
        "preview",
        { ...flags, ops: [set("name", "越权", ["projects", "beta"])] },
        other,
      )
    ).status,
    403,
  );
  assert.equal((await call("versions")).versions.length, 2);
  const published = await publish(args);
  assert.equal(published.status, 200, published.error);
  assert.equal((await publish(args)).status, 409);
  const versions = (await call("versions")).versions;
  assert.equal(versions.length, 3);
  assert.equal(versions[0].by, other.name);
  assert.equal(versions[0].reason, "协调方案");
  assert.deepEqual(
    (await call("version", { revision: published.revision })).data,
    saved.data,
  );
});

test("首次基线涵盖汇总、根任务、下级执行项，后改、清空及删除均可追溯", async (t) => {
  const { call, plan } = await fixture(t);
  const data = plan.data;
  const p = data.projects[0];
  p.rootTasks = [{ ...first(data), id: "solo", baseline: "2027-01-12" }];
  first(data).baseline = "2027-01-11";
  p.features[0].baseline = "2027-01-14";
  assert.equal(
    (await call("save", { ...restore, data, revision: 1 })).status,
    200,
  );
  const saved = structuredClone(data);
  first(data).baseline = "2027-01-08";
  delete p.features[0].baseline;
  delete p.rootTasks;
  assert.equal(
    (await call("save", { ...restore, data, revision: 2 })).status,
    200,
  );
  assert.deepEqual((await call("versions")).firstBaselines, {
    at0: "2027-01-11",
    solo: "2027-01-12",
    a: "2027-01-14",
  });
  assert.deepEqual((await call("version", { revision: 2 })).data, saved);
});

test("只读 Token 可查历史，完整预演按发布权限保护投入且不增加版本", async (t) => {
  const { call, plan } = await fixture(t);
  const { key } = await call("mint", { scope: "read", name: "审阅", days: 1 });
  const read = (op, body = {}) => call(op, body, null, "", key);
  const data = plan.data;
  const args = { ...flags, data, revision: 1 };
  assert.equal((await read("versions")).status, 200);
  assert.equal((await read("version", { revision: 1 })).status, 200);
  assert.equal(
    (await read("snapshot", { revision: 1, reason: "评审" })).status,
    403,
  );
  first(data).profile = [0];
  assert.equal((await read("preview", args)).status, 400);
  first(data).profile = [1, 0];
  assert.equal((await read("preview", { ...args, revision: 2 })).status, 409);
  assert.equal((await read("preview", args)).status, 200);
  assert.equal(
    (await read("publish", { ...args, reason: "协调" })).status,
    403,
  );
  assert.equal((await read("read")).revision, 1);
});

test("遇到未知新版计划时阻止降级保存和批量覆盖，保留原始版本", async (t) => {
  const { call, plan, db } = await fixture(t);
  const future = { ...plan.data, formatVersion: 999 };
  await db.write(
    "UPDATE teams SET revision=2, data=?, history=? WHERE id='demo'",
    JSON.stringify(future),
    JSON.stringify([{ by: owner.name, at: Date.now(), action: "新版计划" }]),
  );
  const args = { ...flags, revision: 2 };
  assert.equal((await call("save", { ...args, data: plan.data })).status, 409);
  assert.equal(
    (await call("batch", { ...args, ops: [set("name", "调整")] })).status,
    409,
  );
  assert.equal(
    (await call("snapshot", { ...args, reason: "核对" })).status,
    409,
  );
  assert.deepEqual((await call("read")).data, future);
  assert.equal((await call("read")).revision, 2);
});

test("跨项目和汇总前置，校验组、权限、旧客户端和层级环，不创建半份版本", async (t) => {
  const { call, plan } = await fixture(t);
  const extra = { ...flags, dependencyTree: true };
  const dst = ["projects", "alpha", "features", "a"];
  const ops = [
    set("predecessors", [{ id: "e", lag: 1, type: "SS" }], dst),
    set("milestoneId", "alpham1", dst),
  ];
  const write = (revision, ops) => call("batch", { ...extra, revision, ops });
  const saved = await write(1, ops);
  assert.equal(saved.status, 200, saved.error);
  assert.equal((await write(1, ops)).status, 409);
  assert.equal(
    (await call("save", { ...flags, data: plan.data, revision: 2 })).status,
    409,
  );
  assert.equal(
    (await call("batch", { ...extra, revision: 2, ops }, other)).status,
    403,
  );
  for (const value of [
    [{ id: "e", type: "MATCH", lag: 0 }],
    [{ id: "at0", lag: 0 }],
    [{ id: "e", type: "SF", lag: 1.5 }],
  ]) {
    assert.equal(
      (await write(2, [set("predecessors", value, dst)])).status,
      400,
    );
  }
  const cycle = await write(2, [
    set(
      "predecessors",
      [{ id: "at0", type: "FF", lag: 0 }],
      ["projects", "beta", "features", "e", "tasks", "et0"],
    ),
  ]);
  assert.equal(cycle.status, 400);
  assert.match(cycle.error, /循环/);
  assert.equal((await call("versions")).versions.length, 2);
  assert.deepEqual(
    (await call("read")).data.projects[0].features[0].predecessors,
    ops[0].value,
  );
});
