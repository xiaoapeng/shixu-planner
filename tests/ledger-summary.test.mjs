import test from "node:test";
import assert from "node:assert/strict";
import { connect } from "../portable/sqlite.mjs";
import { handle } from "../src/server/service.ts";
import { splitNode } from "../src/domain/tree.ts";
import { makeLeaf } from "../src/domain/treeActions.ts";

const owner = { id: "lead", name: "组管" },
  dev = { id: "dev", name: "研发" };
const entry = {
  task: "at1",
  project: "alpha",
  person: "p2",
  title: "任务",
  at: 100,
  by: "甲",
  action: "确认实际投入",
  stage: "development",
  days: 1,
  day: "2024-03-08",
  account: "dev",
};
const change = {
  task: entry.task,
  day: entry.day,
  stage: entry.stage,
  days: 0,
};
async function setup(t) {
  const store = connect();
  t.after(() => store.close());
  let count = 0;
  const db = {
    ...store,
    async all(sql, ...args) {
      const result = await store.all(sql, ...args);
      if (sql.includes("work_events")) count += result.length;
      return result;
    },
  };
  let revision;
  async function call(op, args = {}, user = owner, status = 200) {
    count = 0;
    const res = await handle(db, user, {
      group: "demo",
      op,
      viewer: user.id,
      revision,
      workSummary: true,
      planning: true,
      resources: true,
      featureTree: true,
      dualDelivery: true,
      dependencyTree: true,
      ...args,
    });
    const state = await res.json();
    assert.equal(res.status, status, state.error);
    if (state.revision) revision = state.revision;
    return state;
  }
  const { data } = await call("read");
  await call("join", {}, dev);
  await call("bind", { account: dev.id, person: entry.person });
  return { call, data, store, count: () => count };
}
function seed(store, n, make) {
  store.transaction((sql) => {
    const append = sql.prepare(
      "INSERT INTO work_events(team,seq,payload) VALUES('demo',?,?)",
    );
    for (let i = 0; i < n; i++) append.run(i, JSON.stringify(make(i)));
  });
}

test("万次更正仅取最近记录与有效值，保存、继承、复原和归档不会重读整本台账", async (t) => {
  const { call, data, count, store } = await setup(t);
  seed(store, 10000, (i) =>
    i === 0
      ? { ...entry, action: "开发准出", stage: undefined, days: undefined }
      : i === 1
        ? { ...entry, day: "2024-03-07" }
        : { ...entry, days: i % 2 },
  );
  const snapshot = await store.all(
    "SELECT seq,payload FROM work_events ORDER BY seq",
  );
  const full = await call("read", { workSummary: false });
  assert.equal(full.work.events.length, 10000);
  const summary = await call("read");
  assert.ok(count() <= 25, "摘要传输记录数 " + count());
  assert.deepEqual(summary.work.ledger, full.work.ledger);
  assert.equal(summary.work.historyCounts["alpha/at1"], 10000);
  assert.equal(summary.work.events.length, 21);
  assert.equal(summary.work.events[0].action, "开发准出");
  const saved = await call("logEffort", change, dev);
  assert.ok(count() <= 25);
  assert.equal(saved.work.historyCounts["alpha/at1"], 10001);
  assert.equal(saved.work.ledger.find((x) => x.day === change.day).days, 0);
  assert.deepEqual((await call("read", {}, dev)).work, saved.work);
  assert.deepEqual(
    await store.all(
      "SELECT seq,payload FROM work_events WHERE seq<10000 ORDER BY seq",
    ),
    snapshot,
  );
  const project = data.projects[0];
  splitNode(project, entry.task, "child");
  const promoted = await call("save", { data });
  assert.ok(count() <= 25);
  assert.equal(promoted.work.historyCounts["alpha/child"], 10001);
  assert.deepEqual(promoted.work, (await call("read")).work);
  makeLeaf(project, entry.task, 1);
  const merged = await call("save", { data });
  assert.equal(merged.work.historyCounts["alpha/at1"], 10001);
  assert.deepEqual(merged.work, (await call("read")).work);
  const older = await call("workHistory", {
    task: entry.task,
    project: entry.project,
    offset: 9999,
  });
  assert.equal(older.events.length, 2);
  assert.equal(older.events[1].action, "开发准出");
  await call("save", { data, restorePlan: true });
  assert.equal((await call("read")).work.events, undefined);
  assert.equal(
    (
      await store.one(
        "SELECT count(*) n FROM work_events WHERE json_extract(payload,'$.archived')=1",
      )
    ).n,
    10001,
  );
  assert.equal((await store.one("SELECT count(*) n FROM work_heads")).n, 0);
});

test("按当前账号截取历史，换绑后的更正不会让旧值重新生效，也不会泄漏他人的历史数量", async (t) => {
  const { call, store, count } = await setup(t);
  seed(store, 2000, (i) =>
    i < 30
      ? { ...entry, days: i / 100 }
      : { ...entry, account: "someone", days: 1 },
  );
  const own = await call("read", {}, dev);
  assert.ok(count() <= 26);
  assert.equal(own.work.historyCounts["alpha/at1"], 30);
  assert.equal(own.work.ledger, undefined);
  const full = await call("read", { workSummary: false }, dev);
  assert.deepEqual(own.work.events, full.work.events.slice(-20));
  assert.equal(full.work.events.length, 30);
  await call("logEffort", change, dev, 403);
  const admin = await call("read");
  assert.equal(admin.work.historyCounts["alpha/at1"], 2000);
  assert.equal(admin.work.ledger[0].days, 1);
  await call("bind", { account: "", person: entry.person });
  assert.equal((await call("read", {}, dev)).work.events, undefined);
});

test("摘要与翻页按任务或本人键定位，不扫描其他成员或整个组", async (t) => {
  const { call, store } = await setup(t);
  const all = store.all;
  let found = [];
  store.all = async (sql, ...args) => {
    if (sql.includes("work_events")) {
      const plan = await all("EXPLAIN QUERY PLAN " + sql, ...args);
      found = plan
        .map((p) => p.detail)
        .filter((s) => s.includes("SEARCH work_events USING INDEX"));
    }
    return all(sql, ...args);
  };
  await call("read");
  assert.equal(found.length, 1);
  assert.match(found[0], /work_events_by_task .*<expr>=.*<expr>=/);
  await call("read", {}, dev);
  assert.equal(found.length, 2);
  assert.ok(
    found.some((s) =>
      /work_events_by_actor .*<expr>=.*<expr>=.*<expr>=.*<expr>=/.test(s),
    ),
  );
  for (const user of [dev, owner]) {
    await call(
      "workHistory",
      { project: "alpha", task: "at1", offset: 0 },
      user,
    );
    assert.equal(found.length, 1);
    assert.match(
      found[0],
      user === owner ? /work_events_by_task/ : /work_events_by_actor/,
    );
  }
});

test("普通成员刷新、轮询只查自己可见的项目或本人相关有效值", async (t) => {
  const { call, store, count } = await setup(t);
  seed(store, 1200, (i) =>
    i === 0
      ? entry
      : { ...entry, person: "p3", account: "other", task: "other-" + i },
  );
  const summary = await call("read", {}, dev);
  assert.equal(summary.work.ledger.length, 1);
  assert.equal(count(), 1);
  const poll = await call("poll", { revision: 0 }, dev);
  assert.deepEqual(poll.work, summary.work);
  assert.equal(count(), 1);
  const admin = await call("read");
  assert.equal(admin.work.ledger.length, 1200);
  assert.equal(admin.work.events.length, 1200);
});

test("多任务、多天且夹有长更正历史时，摘要取号次数不会按有效值页数反复增长", async (t) => {
  const { call, store, count } = await setup(t);
  const n = 512 * 16;
  seed(store, n + 5000, (i) =>
    i < n
      ? {
          ...entry,
          task: "task" + Math.floor(i / 16),
          day: "2024-03-" + String((i % 16) + 1).padStart(2, "0"),
        }
      : { ...entry, days: i % 2 },
  );
  const all = store.all;
  let selects = 0;
  store.all = async (sql, ...args) => {
    if (sql.includes("UNION")) selects++;
    return all(sql, ...args);
  };
  const state = await call("read");
  assert.ok(selects <= 2, "重复选择所有任务的摘要次数 " + selects);
  assert.ok(count() <= n + 40);
  assert.equal(state.work.ledger.length, n + 1);
  assert.equal(state.work.historyCounts["alpha/at1"], 5000);
  assert.deepEqual(
    state.work.ledger,
    (await call("read", { workSummary: false })).work.ledger,
  );
  let pages = 0;
  store.all = async (sql, ...args) => {
    const result = await all(sql, ...args);
    if (sql.includes("work_events") && ++pages === 1)
      await store.write("UPDATE teams SET revision=revision+1 WHERE id='demo'");
    return result;
  };
  const rejected = await call("read", {}, owner, 409);
  assert.equal(rejected.work, undefined);
});

test("本人和代填人交替更正时，摘要与完整核算保留相同的首次可见顺序", async (t) => {
  const { call, store } = await setup(t);
  seed(store, 55, (i) => {
    if (i === 1) return { ...entry, account: "other" };
    if (i === 3) return { ...entry, day: "2024-03-09" };
    if (i >= 5) return { ...entry, day: "2024-03-10" };
    return { ...entry, days: i / 10 };
  });
  const full = await call("read", { workSummary: false }, dev);
  const compact = await call("read", {}, dev);
  assert.deepEqual(compact.work.ledger, full.work.ledger);
  assert.deepEqual(
    compact.work.ledger.map((r) => [r.day, r.days]),
    [
      ["2024-03-08", 0.4],
      ["2024-03-09", 1],
      ["2024-03-10", 1],
    ],
  );
});
