import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { today } from "../src/domain/plan.ts";
import { sample } from "../src/domain/sample.ts";
import { handle } from "../src/server/service.ts";
import { validate } from "../src/server/validate.ts";
import { connect } from "../portable/sqlite.mjs";

const owner = { id: "lead", name: "负责人" };
const observer = { id: "guest", name: "旁观者" };
const flags = {
  resources: true,
  planning: true,
  featureTree: true,
  dependencyTree: true,
  dualDelivery: true,
};
const log = { task: "at1", stage: "development", day: today(), days: 0.5 };

function request(db, user, op, args = {}) {
  return handle(db, user, {
    group: "demo",
    op,
    viewer: user.id,
    ...flags,
    ...args,
  });
}

async function ok(response) {
  const result = await response.json();
  assert.equal(response.status, 200, result.error);
  return result;
}

test("接近 900 KB 的 0003 台账升级后可连续更正，不重写旧记录，重启仍可查", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "shixu-ledger-limit-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "legacy.sqlite");
  const migrations = new URL("../drizzle/", import.meta.url);
  const old = new DatabaseSync(file);
  old.exec("CREATE TABLE applied(name TEXT PRIMARY KEY)");
  for (const name of readdirSync(migrations)
    .filter((f) => /^000[0-3]_.*\.sql$/.test(f))
    .sort()) {
    old.exec(readFileSync(new URL(name, migrations), "utf8"));
    old.prepare("INSERT INTO applied VALUES (?)").run(name);
  }
  const data = validate(sample());
  const task = data.projects[0].features[0].tasks[1];
  const event = {
    ...log,
    project: "alpha",
    title: task.name,
    person: task.owner,
    action: "确认实际投入",
    at: 1234567890123,
    by: owner.name,
  };
  const work = { version: 1, links: [], progress: [], events: [] };
  const size = Buffer.byteLength(JSON.stringify(event)) + 1;
  const count = Math.floor(
    (899990 - Buffer.byteLength(JSON.stringify(work))) / size,
  );
  work.events = Array(count).fill(event);
  // Fit inside the old limit. One more entry from the service must exceed it.
  const padding = 899990 - Buffer.byteLength(JSON.stringify(work));
  work.events[0] = { ...event, title: "x".repeat(padding) + event.title };
  const raw = JSON.stringify(work);
  assert.equal(Buffer.byteLength(raw), 899990);
  old
    .prepare("INSERT INTO teams VALUES ('demo','旧组',7,?,?,'[]',?)")
    .run(
      JSON.stringify(data),
      JSON.stringify([{ ...owner, manager: true, projects: [] }]),
      raw,
    );
  old.close();

  let db = connect(file);
  t.after(() => db.close());
  const fixed = await ok(
    await request(db, owner, "logEffort", { ...log, revision: 7, days: 0 }),
  );
  assert.equal(fixed.work.ledger.length, 1);
  assert.equal(fixed.work.ledger[0].days, 0);
  const latest = await ok(
    await request(db, owner, "logEffort", { ...log, revision: 8, days: 0.25 }),
  );
  assert.equal(latest.revision, 9);
  db.close();
  db = connect(file);
  const state = await ok(await request(db, owner, "read"));
  assert.deepEqual(state.work, latest.work);
  assert.equal(state.work.ledger[0].days, 0.25);
  const compact = await ok(
    await request(db, owner, "read", { workSummary: true }),
  );
  assert.equal(compact.work.historyCounts["alpha/at1"], count + 2);
  assert.equal(compact.work.events.length, 20);
  assert.deepEqual(compact.work.ledger, state.work.ledger);
  assert.ok(Buffer.byteLength(JSON.stringify(compact.work)) < 8000);
  const row = await db.one("SELECT work,work_delta FROM teams WHERE id='demo'");
  assert.equal(JSON.parse(row.work).events, undefined);
  assert.equal(row.work_delta, null);
  const stored = await db.all(
    "SELECT seq,payload FROM work_events WHERE team='demo' ORDER BY seq",
  );
  assert.equal(stored.length, count + 2);
  for (const [i, record] of stored.entries()) {
    assert.equal(record.seq, i);
    if (i < count) assert.deepEqual(JSON.parse(record.payload), work.events[i]);
  }
  assert.deepEqual(
    stored.slice(-2).map((e) => JSON.parse(e.payload).days),
    [0, 0.25],
  );
  assert.equal((await db.one("SELECT count(*) n FROM plan_versions")).n, 1);

  // Change authorization after the first ledger page. A later page may
  // belong to a different principal and must never be sent with this read.
  let changed = false;
  const interleaved = {
    ...db,
    async all(sql, ...args) {
      const result = await db.all(sql, ...args);
      if (!changed && sql.includes("work_events")) {
        changed = true;
        await db.write(
          "UPDATE teams SET members=?,revision=revision+1 WHERE id='demo'",
          JSON.stringify([{ ...observer, manager: true, projects: [] }]),
        );
      }
      return result;
    },
  };
  const interrupted = await request(interleaved, owner, "read");
  assert.ok(changed);
  assert.equal(interrupted.status, 409);
  assert.equal((await interrupted.json()).work, undefined);
  assert.equal((await request(db, owner, "read")).status, 403);
});

test("两端同时报工只提交一次，越权、过期和畸形请求不能改动台账", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "shixu-ledger-race-"));
  const file = join(dir, "concurrent.sqlite");
  const desktop = connect(file);
  const phone = connect(file);
  t.after(() => {
    desktop.close();
    phone.close();
    rmSync(dir, { recursive: true, force: true });
  });
  await ok(await request(desktop, owner, "read"));
  const { revision } = await ok(await request(phone, observer, "join"));
  const responses = await Promise.all([
    request(desktop, owner, "logEffort", { ...log, revision }),
    request(phone, owner, "logEffort", { ...log, revision, days: 0 }),
  ]);
  assert.deepEqual(responses.map((r) => r.status).sort(), [200, 409]);
  const saved = await ok(responses.find((r) => r.ok));
  assert.equal(saved.revision, revision + 1);
  const committed = await desktop.all("SELECT * FROM work_events");
  assert.equal(committed.length, 1);
  assert.equal(
    JSON.parse(committed[0].payload).days,
    saved.work.ledger[0].days,
  );
  const current = { ...log, revision: saved.revision };
  for (const [actor, changes, code] of [
    [observer, {}, 403],
    [owner, { revision }, 409],
    [owner, { days: -1 }, 400],
    [owner, { work_delta: { archive: true } }, 400],
  ]) {
    const rejected = await request(phone, actor, "logEffort", {
      ...current,
      ...changes,
    });
    assert.equal(rejected.status, code);
  }
  assert.deepEqual(await phone.all("SELECT * FROM work_events"), committed);
  assert.deepEqual(await ok(await request(phone, owner, "read")), saved);
  const restricted = await ok(await request(phone, observer, "read"));
  assert.equal(restricted.work.events, undefined);
  assert.equal(restricted.work.ledger, undefined);
});

test("同次保存的第二条事件写入失败时，首条、交付日、历史和组版本一起回滚", async (t) => {
  const db = connect();
  t.after(() => db.close());
  const { revision, data } = await ok(await request(db, owner, "read"));
  for (const task of data.projects[0].features[0].tasks.slice(0, 2))
    task.actual = log.day;
  const original = await db.one("SELECT * FROM teams");
  const plans = await db.all("SELECT * FROM plan_versions");
  await db.write(`CREATE TRIGGER interrupt_ledger BEFORE INSERT ON work_events
     WHEN NEW.seq=1 BEGIN SELECT RAISE(ABORT,'interrupt'); END`);
  const rejected = await request(db, owner, "save", { revision, data });
  assert.equal(rejected.status, 500);
  assert.deepEqual(await db.all("SELECT * FROM work_events"), []);
  assert.deepEqual(await db.one("SELECT * FROM teams"), original);
  assert.deepEqual(await db.all("SELECT * FROM plan_versions"), plans);
  await db.write("DROP TRIGGER interrupt_ledger");
  const saved = await ok(await request(db, owner, "save", { revision, data }));
  assert.equal(saved.revision, revision + 1);
  assert.deepEqual(
    saved.work.events.map((e) => e.task),
    ["at0", "at1"],
  );
  assert.deepEqual(await ok(await request(db, owner, "read")), saved);
  assert.equal((await db.one("SELECT count(*) n FROM plan_versions")).n, 2);
});
