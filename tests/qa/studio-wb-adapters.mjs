import assert from "node:assert/strict";
import { Miniflare } from "miniflare";
import { readFileSync, readdirSync } from "node:fs";
import { d1Store } from "../../src/server/d1.ts";
import { handle } from "../../src/server/service.ts";
import { connect } from "../../portable/sqlite.mjs";
import { sample } from "../../src/domain/sample.ts";
import { schedule } from "../../src/domain/plan.ts";
import { today } from "../../src/runtime.ts";
import {
  fixStudio,
  assignStudio,
  moveStudio,
} from "../../src/domain/studioCapacity.ts";
const day = (i) => "2027-01-" + String(i).padStart(2, "0");
const runtime = new Miniflare({
  host: "127.0.0.1",
  port: 0,
  modules: true,
  compatibilityDate: "2026-05-01",
  script: 'export default {fetch(){return new Response("ok")}}',
  d1Databases: ["DB"],
  d1Persist: false,
});
const sqlite = connect(":memory:");
async function exercise(db) {
  const group = "isolated",
    manager = { id: "owner", name: "甲", manager: true, projects: [] };
  const call = async (op, body = {}, status = 200) => {
    const r = await handle(db, manager, { op, group, ...body });
    const x = await r.json();
    assert.equal(r.status, status, x.error || op);
    return x;
  };

  const data = sample(),
    p = data.projects[0];
  data.projects = [p];
  data.calendar = {};
  Object.assign(p, {
    features: [],
    marks: [],
    phases: [],
    from: day(1),
    to: day(31),
    rootTasks: ["a", "b", "f"].map((id) => ({
      id,
      name: id,
      owner: "",
      start: "",
      days: 1,
      rate: 1,
    })),
  });
  await db.write(
    "INSERT INTO teams(id,name,revision,data,members,history) VALUES(?, '隔离',7,?,?,'[]')",
    group,
    JSON.stringify(data),
    JSON.stringify([manager]),
  );
  const initial = await call("read");
  const flags = {
    resources: true,
    planning: true,
    featureTree: true,
    dependencyTree: true,
    dualDelivery: true,
    phaseDependencies: true,
    phaseDeadlines: true,
    studio: true,
  };
  const fix = fixStudio(data, p.id, "f", "p2", day(4), day(9), 0.13, day(1));
  const batch = assignStudio(fix, p.id, ["a", "b"], "p2", day(1));
  const placed = moveStudio(batch, p.id, ["a", "b"], day(4), day(1));
  const save = (data, revision, status = 200, changes = {}) =>
    call(
      "save",
      {
        ...flags,
        data,
        revision,
        action: "隔离核对",
        studioDay: today(),
        ...changes,
      },
      status,
    );
  const first = await save(placed, initial.revision);
  const edited = structuredClone(first.data);
  edited.calendar[day(9)] = true;
  const second = await save(edited, first.revision);
  const total = (x) => x.data.projects[0].rootTasks[2].days;
  assert.equal(total(first), 0.65);
  assert.equal(total(second), 0.78);
  const invalid = structuredClone(second.data);
  for (let i = 4; i <= 9; i++) invalid.calendar[day(i)] = false;
  assert.match((await save(invalid, second.revision, 400)).error, /工作日/);
  await save(edited, first.revision, 409);
  await save(edited, second.revision, 409, { studio: false });
  const read = await call("read");
  assert.equal(read.revision, second.revision);
  assert.deepEqual(read.data, second.data);
  invalid.calendar[day(9)] = true;
  const third = await save(invalid, read.revision);
  assert.equal(total(third), 0.13);
  assert.equal(third.revision, first.revision + 2);
  assert.deepEqual(third.data.projects[0].studio, placed.projects[0].studio);
  for (const entry of [first, second])
    assert.deepEqual(
      (await call("version", { revision: entry.revision })).data,
      entry.data,
    );
  // Two open tabs edit different parts of the same revision. Either tab may
  // finish first but no result may contain pieces from the rejected change.
  let current = third;
  for (let i = 0; i < 12; i++) {
    const draft = structuredClone(current.data);
    const layout = draft.projects[0].studio;
    [layout.order[0], layout.order[1]] = [layout.order[1], layout.order[0]];
    layout.batches[0].reverse();
    const rate = layout.fixed[0].rate === 0.13 ? 0.19 : 0.13;
    const other = fixStudio(
      current.data,
      p.id,
      "f",
      "p2",
      day(4),
      day(9),
      rate,
      day(1),
    );
    const drafts = i % 2 ? [draft, other] : [other, draft];
    const responses = await Promise.all(
      drafts.map((entry, k) =>
        handle(db, manager, {
          op: "save",
          group,
          ...flags,
          data: entry,
          revision: current.revision,
          action: "并发 " + i + "-" + k,
          studioDay: today(),
        }),
      ),
    );
    assert.deepEqual(responses.map((r) => r.status).sort(), [200, 409]);
    const winner = responses.findIndex((r) => r.status === 200);
    const persisted = await call("read");
    assert.equal(persisted.revision, current.revision + 1);
    assert.deepEqual(persisted.data, drafts[winner]);
    assert.deepEqual(
      (await call("version", { revision: current.revision })).data,
      current.data,
    );
    current = persisted;
  }
  console.log(
    "同版调序和固定投入并发保存 12 轮，一次成功、一次冲突，原版本与获胜版本均完整",
  );
  const combined = await phaseWrites(db, manager, flags, false);
  assert.deepEqual(await phaseWrites(db, manager, flags, true), combined);
  const receipts = await sameNameReceipts(db, manager, flags, placed);
  return [...[first, second, third].map((x) => x.data), combined, receipts];
}

async function sameNameReceipts(db, manager, flags, placed) {
  const group = "receipts";
  const peer = { ...manager, id: "peer" },
    reader = { ...manager, id: "observer", manager: false };
  const call = async (op, body = {}, status = 200, who = manager) => {
    const r = await handle(db, who, { op, group, viewer: who.id, ...body });
    const x = await r.json();
    assert.equal(r.status, status, x.error || op);
    return x;
  };

  await db.write(
    "INSERT INTO teams(id,name,revision,data,members,history) VALUES(?, '同名回执',7,?,?,'[]')",
    group,
    JSON.stringify(placed),
    JSON.stringify([manager, peer, reader]),
  );
  const initial = await call("read");

  const snapshots = [];
  for (let i = 0; i < 4; i++) {
    const [writer, other] = i % 2 ? [peer, manager] : [manager, peer];
    const revision = initial.revision + i;
    const changed = structuredClone(placed);
    changed.projects[0].name = "计划" + i;
    const req = {
      ...flags,
      revision,
      data: changed,
      action: "沉浸排期 · 项目",
      studioDay: today(),
      writeId: crypto.randomUUID(),
    };
    const previous = await call("read", {}, 200, writer);
    await call("save", { ...req, writeId: crypto.randomUUID() }, 403, reader);
    await call("save", { ...req, studioDay: "2027-02-29" }, 400, writer);
    const unchanged = await call("read", {}, 200, writer);
    assert.equal(unchanged.revision, revision);
    assert.deepEqual(unchanged.data, previous.data);
    assert.equal(unchanged.confirmedWrite, previous.confirmedWrite);
    const saved = await call("save", req, 200, writer);
    await call("save", { ...req, writeId: crypto.randomUUID() }, 409, other);
    assert.equal(saved.revision, revision + 1);
    for (const op of ["read", "poll"]) {
      const ours = await call(op, { revision }, 200, writer);
      const theirs = await call(op, { revision }, 200, other);
      assert.equal(ours.confirmedWrite, req.writeId);
      assert.equal(theirs.confirmedWrite, undefined);
      const visible = await call(op, { revision }, 200, reader);
      assert.equal(visible.confirmedWrite, undefined);
      assert.deepEqual(visible.data, ours.data);
      assert.equal(ours.me.id, writer.id);
      assert.equal(theirs.me.id, other.id);
      assert.deepEqual(ours.data, changed);
      assert.deepEqual(theirs.data, ours.data);
      assert.deepEqual(theirs.history, ours.history);
      assert.ok(
        ours.history.every((row) => !Object.hasOwn(row, "confirmation")),
      );
    }
    const prior = await call("version", { revision }, 200, other);
    assert.deepEqual(prior.data, snapshots.at(-1) ?? initial.data);
    snapshots.push(saved.data);
  }
  console.log("同名成员交替写入，回执仅返回给提交者", snapshots.length);
  return snapshots;
}

async function phaseWrites(db, manager, flags, reverse) {
  const group = reverse ? "phaseback" : "phasepair",
    fri = day(29),
    sat = day(30),
    mon = "2027-02-01";
  const data = sample(),
    p = data.projects[0];
  const a = {
    id: "pending",
    name: "待排项",
    owner: "p2",
    days: 0.69,
    rate: 1,
    start: "",
  };
  Object.assign(p, {
    from: fri,
    to: "2027-02-09",
    features: [],
    marks: [],
    phases: [],
    rootTasks: [a],
  });
  const q = {
    ...p,
    id: "q",
    name: "外部",
    phases: [
      { id: "early", name: "开始", date: fri, color: 0 },
      { id: "late", name: "值守", date: sat, color: 1 },
    ],
    rootTasks: [
      { ...a, id: "ext", name: "值班", start: mon, rate: 0.12, days: 0.12 },
    ],
    overheads: [
      {
        id: "stage",
        name: "分段",
        owner: "p2",
        scope: "project",
        mode: "phases",
        rates: { early: 0.45, late: 0.86 },
      },
      {
        id: "flat",
        name: "分摊",
        owner: "p2",
        scope: "custom",
        mode: "fixed",
        from: fri,
        to: mon,
        days: 0.03,
      },
    ],
  };
  data.projects = [p, q];
  data.calendar = {};
  await db.write(
    "INSERT INTO teams(id,name,revision,data,members,history) VALUES(?,?,7,?,?,'[]')",
    group,
    "双端" + group,
    JSON.stringify(data),
    JSON.stringify([manager]),
  );
  const call = async (body, status = 200) => {
    const response = await handle(db, manager, { group, ...body });
    const value = await response.json();
    assert.equal(response.status, status, value.error || body.op);
    return value;
  };
  const make = (data, revision, n) => ({
    op: "save",
    ...flags,
    revision,
    data,
    viewer: manager.id,
    writeId: "a0000000-0000-4000-8000-" + String(n).padStart(12, "0"),
    studioDay: today(),
    action: "隔离双端 " + n,
  });
  const place = (d) => moveStudio(d, p.id, [a.id], fri, day(1), true);
  const load = (x) =>
    schedule(x.data.projects[0].rootTasks[0], x.data.calendar).slots.map(
      (s) => s.load,
    );
  const read = () => call({ op: "read" });
  const working = structuredClone(data);
  working.calendar[sat] = true;
  const pair = [make(place(data), 7, 1), make(working, 7, 2)];
  if (reverse) pair.reverse();
  const responses = await Promise.all(
    pair.map((body) => handle(db, manager, { group, ...body })),
  );
  assert.deepEqual(responses.map((r) => r.status).sort(), [200, 409]);
  const winner = responses.findIndex((r) => r.status === 200);
  const first = await read();
  assert.equal(first.revision, 8);
  assert.equal(first.confirmedWrite, pair[winner].writeId);
  assert.deepEqual(first.data, pair[winner].data);
  await call(pair[1 - winner], 409);
  assert.equal((await read()).confirmedWrite, first.confirmedWrite);
  const merged = structuredClone(first.data);
  merged.calendar[sat] = true;
  const request = make(place(merged), 8, 3);
  await call(request);
  const second = await read();
  assert.equal(second.confirmedWrite, request.writeId);
  assert.deepEqual(load(second), [0.54, 0.13, 0.01, 0.01]);
  assert.deepEqual(
    (await call({ op: "version", revision: 8 })).data,
    first.data,
  );
  const delayed = structuredClone(second.data);
  delayed.projects[1].phases[1].date = mon;
  const third = make(place(delayed), 9, 4);
  await call(third);
  await call(request, 409);
  const final = await read();
  assert.equal(final.revision, 10);
  assert.equal(final.confirmedWrite, third.writeId);
  assert.deepEqual(load(final), [0.54, 0.15]);
  assert.deepEqual(final.data.projects[1], delayed.projects[1]);
  assert.deepEqual(
    (await call({ op: "version", revision: 9 })).data,
    second.data,
  );
  assert.ok(final.history.every((x) => !Object.hasOwn(x, "confirmation")));
  console.log({
    first: pair[winner].action,
    confirmed: final.revision,
    slots: load(final),
  });
  return final.data;
}
try {
  const db = await runtime.getD1Database("DB");
  const dir = new URL("../../drizzle/", import.meta.url);
  for (const file of readdirSync(dir)
    .filter((x) => x.endsWith(".sql"))
    .sort()) {
    const sql = readFileSync(new URL(file, dir), "utf8")
      .split("--> statement-breakpoint")
      .map((s) => s.trim())
      .filter(Boolean);
    await db.batch(sql.map((s) => db.prepare(s)));
  }
  const local = await exercise(sqlite);
  const hosted = await exercise(d1Store(db));
  assert.deepEqual(hosted, local);
  console.log(
    "SQLite 与本地 D1 三版计划一致，零工作日回滚、旧版拦截、同版重试、历史回读通过",
  );
} finally {
  sqlite.close();
  await runtime.dispose();
}
