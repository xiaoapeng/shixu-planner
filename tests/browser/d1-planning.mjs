// Local, non-persistent D1 in workerd. No Cloudflare account or remote bindings.
import { Miniflare } from "miniflare";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { d1Store } from "../../src/server/d1.ts";
import { handle } from "../../src/server/service.ts";
import { today } from "../../src/runtime.ts";
const mf = new Miniflare({
  host: "127.0.0.1",
  port: 0,
  modules: true,
  compatibilityDate: "2026-05-01",
  script: 'export default {fetch(){return new Response("ok")}}',
  d1Databases: ["DB"],
  d1Persist: false,
});
try {
  const db = await mf.getD1Database("DB");
  const store = d1Store(db);
  const dir = new URL("../../drizzle/", import.meta.url);
  const files = readdirSync(dir)
    .filter((x) => x.endsWith(".sql"))
    .sort();
  async function migrate(file, interrupt = false) {
    const statements = readFileSync(new URL(file, dir), "utf8")
      .split("--> statement-breakpoint")
      .map((x) => x.trim())
      .filter(Boolean);
    if (interrupt) statements.push("INSERT INTO teams SELECT * FROM teams");
    await db.batch(statements.map((s) => db.prepare(s)));
  }
  const call = async (op, args = {}, status = 200) => {
    const r = await handle(
      store,
      { id: "demo", name: "测试" },
      { op, group: "demo", ...args },
    );
    const x = await r.json();
    assert.equal(r.status, status, x.error);
    return x;
  };
  await migrate(files[0]);
  const original = await call("read");
  assert.equal(original.work, undefined);
  await migrate(files[1]);
  const data = structuredClone(original.data);
  data.projects[0].features[0].tasks[0].baseline = "2027-01-06";
  // Reproduce a historical 0001 write, before project baselines existed.
  await store.write(
    "UPDATE teams SET data=?,revision=revision+1,history=? WHERE id='demo'",
    JSON.stringify(data),
    JSON.stringify([{ at: 1, by: "测试", action: "首次承诺" }]),
  );
  await migrate(files[2]);
  const before = await call("read");
  const beforeVersions = await call("versions");
  // Force a unique constraint violation after ALTER and retry the same batch.
  await assert.rejects(migrate(files[3], true), /UNIQUE/i);
  assert.deepEqual(await call("read"), before);
  await migrate(files[3]);
  // A second group isolates old ledger history from the planning assertions.
  // Equal timestamps, explicit zero, and an archived entry after the zero
  // distinguish array order from time sorting and last-visible resolution.
  const legacy = {
    project: "alpha",
    task: "at1",
    day: today(),
    stage: "development",
    days: 0.5,
    title: "联调",
    person: "p2",
    account: "demo",
    action: "确认实际投入",
    by: "测试",
    at: 1000,
  };
  const events = [
    legacy,
    { ...legacy, days: 0 },
    { ...legacy, archived: true },
  ];
  const oldWork = JSON.stringify({
    version: 1,
    links: [{ account: "demo", person: "p2" }],
    progress: [],
    events,
  });
  await store.write(
    "INSERT INTO teams (id,name,revision,data,members,history,work) SELECT 'legacy','旧组',revision,data,members,history,? FROM teams WHERE id='demo'",
    oldWork,
  );
  const oldTeam = await store.one("SELECT * FROM teams WHERE id='legacy'");
  const oldPlans = await store.all(
    "SELECT * FROM plan_versions WHERE team='legacy'",
  );
  // During a rolling upgrade the new worker can read a 0003 group, but
  // cannot continue growing the old inline representation.
  const beforeSplit = await call("read", { group: "legacy" });
  const correction = {
    group: "legacy",
    revision: oldTeam.revision,
    dualDelivery: true,
    task: "at1",
    day: legacy.day,
    stage: "development",
    days: 0.75,
  };
  await call("logEffort", correction, 409);
  await assert.rejects(migrate(files[4], true), /UNIQUE/i);
  assert.deepEqual(
    await store.one("SELECT * FROM teams WHERE id='legacy'"),
    oldTeam,
  );
  assert.equal(
    (await store.all("SELECT name FROM sqlite_master WHERE name='work_events'"))
      .length,
    0,
  );
  await migrate(files[4]);
  const rawLedger = await store.all(
    "SELECT * FROM work_events ORDER BY team,seq",
  );
  await assert.rejects(migrate(files[5], true), /UNIQUE/i);
  assert.equal(
    (await store.all("SELECT name FROM sqlite_master WHERE name='work_heads'"))
      .length,
    0,
  );
  assert.deepEqual(
    await store.all("SELECT * FROM work_events ORDER BY team,seq"),
    rawLedger,
  );
  await migrate(files[5]);
  await assert.rejects(migrate(files[6], true), /UNIQUE/i);
  assert.equal(
    (
      await store.all(
        "SELECT 1 FROM sqlite_master WHERE name='work_identities'",
      )
    ).length,
    0,
  );
  await migrate(files[6]);
  const triggerSQL =
    "SELECT sql FROM sqlite_master WHERE name='remember_work_identities'";
  const identitySQL =
    "SELECT * FROM work_identities ORDER BY team,project,node";
  const originalTrigger = await store.one(triggerSQL);
  const originalIDs = await store.all(identitySQL);
  await assert.rejects(migrate(files[7], true), /UNIQUE/i);
  assert.deepEqual(await store.one(triggerSQL), originalTrigger);
  assert.deepEqual(await store.all(identitySQL), originalIDs);
  await migrate(files[7]);
  assert.match((await store.one(triggerSQL)).sql, /AS MATERIALIZED/i);
  assert.deepEqual(await store.all(identitySQL), originalIDs);
  for (const file of files.slice(8)) await migrate(file);
  assert.deepEqual(
    await store.all(
      "SELECT team FROM work_identities WHERE project='alpha' AND node='at1' ORDER BY team",
    ),
    [{ team: "demo" }, { team: "legacy" }],
  );
  assert.deepEqual(
    await store.all("SELECT * FROM work_events ORDER BY team,seq"),
    rawLedger,
  );
  assert.deepEqual(
    await store.all(
      "SELECT seq,n,first_seq FROM work_heads WHERE team='legacy'",
    ),
    [{ seq: 1, n: 2, first_seq: 0 }],
  );
  const rows = async () =>
    (
      await store.all(
        "SELECT seq,payload FROM work_events WHERE team='legacy' ORDER BY seq",
      )
    ).map((row) => [row.seq, JSON.parse(row.payload)]);
  assert.deepEqual(
    await rows(),
    events.map((e, i) => [i, e]),
  );
  const migrated = await call("read", { group: "legacy" });
  assert.deepEqual(migrated, beforeSplit);
  assert.deepEqual(
    await call("read", { group: "legacy", workSummary: true }),
    migrated,
  );
  assert.equal(migrated.revision, oldTeam.revision);
  assert.equal(migrated.work.person, "p2");
  assert.deepEqual(
    migrated.work.events.map((e) => e.days),
    [0.5, 0],
  );
  assert.deepEqual(
    migrated.work.ledger.map((e) => e.days),
    [0],
  );
  assert.equal(migrated.work.ledger[0].account, undefined);
  await store.write(`CREATE TRIGGER interrupt_ledger BEFORE INSERT ON work_events
    BEGIN SELECT RAISE(ABORT,'interrupt'); END`);
  await call("logEffort", correction, 500);
  assert.deepEqual(await call("read", { group: "legacy" }), migrated);
  assert.deepEqual(
    await rows(),
    events.map((e, i) => [i, e]),
  );
  await store.write("DROP TRIGGER interrupt_ledger");
  const corrected = await call("logEffort", {
    ...correction,
    workSummary: true,
  });
  assert.equal(corrected.revision, migrated.revision + 1);
  assert.deepEqual(
    corrected.work.ledger.map((e) => e.days),
    [0.75],
  );
  await call("logEffort", correction, 409);
  assert.equal((await rows()).length, 4);
  assert.deepEqual(await call("read", { group: "legacy" }), corrected);
  const pageArgs = {
    group: "legacy",
    viewer: "demo",
    project: "alpha",
    task: "at1",
    revision: corrected.revision,
    offset: 1,
  };
  assert.deepEqual(
    (await call("workHistory", pageArgs)).events,
    [...migrated.work.events].reverse(),
  );
  await call("workHistory", { ...pageArgs, revision: migrated.revision }, 409);
  await call("workHistory", { ...pageArgs, offset: -1 }, 400);
  const split = await store.one(
    "SELECT work,work_delta FROM teams WHERE id='legacy'",
  );
  assert.equal(JSON.parse(split.work).events, undefined);
  assert.equal(split.work_delta, null);
  assert.deepEqual(
    await store.all("SELECT * FROM plan_versions WHERE team='legacy'"),
    oldPlans,
  );
  await store.write(
    "UPDATE teams SET work_delta=?,revision=revision+1 WHERE id='legacy'",
    JSON.stringify({
      append: Array.from({ length: 100 }, (_, i) => ({
        ...legacy,
        days: i / 100,
      })),
    }),
  );
  const compact = await call("read", { group: "legacy", workSummary: true });
  assert.equal(compact.work.historyCounts["alpha/at1"], 103);
  assert.equal(compact.work.events.length, 20);
  assert.equal(compact.work.ledger[0].days, 0.99);
  await store.write(
    "UPDATE teams SET work_delta=?,revision=revision+1 WHERE id='legacy'",
    JSON.stringify({
      moves: [{ project: "alpha", task: "at1", to: "new_task" }],
    }),
  );
  assert.equal(
    (await call("read", { group: "legacy", workSummary: true })).work
      .historyCounts["alpha/new_task"],
    103,
  );
  await store.write(
    "UPDATE teams SET work_delta=?,revision=revision+1 WHERE id='legacy'",
    JSON.stringify({ archive: true }),
  );
  assert.equal(
    (await call("read", { group: "legacy", workSummary: true })).work.events,
    undefined,
  );
  assert.equal((await rows()).length, 104);
  const { work, ...after } = await call("read");
  assert.deepEqual(after, before);
  assert.deepEqual(work, {
    progress: [],
    accounts: [{ id: "demo", name: "测试" }],
  });
  assert.deepEqual(await call("versions"), beforeVersions);
  assert.equal((await call("versions")).firstBaselines.at0, "2027-01-06");
  data.projects[0].features[0].tasks[0].baseline = "2027-01-05";
  data.projects[0].features[0].baseline = "2027-01-08";
  await call("save", {
    revision: original.revision + 1,
    data,
    restorePlan: true,
    action: "修订",
    featureTree: true,
    planning: true,
  });
  await call("snapshot", { revision: original.revision + 2, reason: "评审" });
  const { versions, firstBaselines } = await call("versions");
  assert.equal(versions.length, 4);
  assert.equal(firstBaselines.at0, "2027-01-06");
  assert.equal(firstBaselines.a, "2027-01-08");
  const page = await call("versions", { limit: 2 });
  assert.equal(page.hasMore, true);
  assert.deepEqual(page.firstBaselines, firstBaselines);
  const rest = await call("versions", {
    limit: 2,
    beforeRevision: page.versions[1].revision,
  });
  assert.equal(rest.hasMore, false);
  assert.deepEqual([...page.versions, ...rest.versions], versions);
  assert.deepEqual(
    (await call("version", { revision: original.revision })).data,
    original.data,
  );
  assert.deepEqual(
    (await call("version", { revision: original.revision + 2 })).data,
    data,
  );
  const next = await call("read");
  assert.equal(next.resources, true);
  const project = next.data.projects[0];
  project.overheads = [
    {
      id: "watch",
      name: "技术看护",
      mode: "rate",
      scope: "project",
      owner: "p0",
      rate: 0.25,
    },
  ];
  Object.assign(project.features[0].tasks[0], {
    owner: "",
    role: "软件",
    mode: "event",
    days: 0,
  });
  const writeId = crypto.randomUUID();
  await call(
    "snapshot",
    { revision: next.revision, reason: "评审", viewer: "another", writeId },
    409,
  );
  const saved = await call("save", {
    viewer: next.me.id,
    writeId,
    revision: next.revision,
    resources: true,
    planning: true,
    featureTree: true,
    dependencyTree: true,
    data: next.data,
  });
  assert.equal((await call("read")).confirmedWrite, writeId);
  assert.ok(!JSON.stringify(saved.history).includes(writeId));
  assert.deepEqual(
    (await call("version", { revision: saved.revision })).data,
    next.data,
  );
  assert.deepEqual(
    (await call("version", { revision: original.revision })).data,
    original.data,
  );
  assert.ok((await call("report")).projects[0].overheads[0].days > 0);
  const prior = await call("versions");
  const bound = await call("bind", {
    revision: saved.revision,
    person: "p2",
    account: "demo",
  });
  const reviewed = await call("progress", {
    revision: bound.revision,
    task: "at1",
    status: "review",
    note: "完成申请",
  });
  assert.equal((await call("read")).confirmedWrite, undefined);
  assert.equal(reviewed.work.person, "p2");
  assert.equal(reviewed.work.progress[0].note, "完成申请");
  assert.deepEqual(reviewed.history, saved.history);
  assert.deepEqual(await call("versions"), prior);
  const accepted = await call("accept", {
    revision: reviewed.revision,
    task: "at1",
    actual: today(),
  });
  assert.deepEqual(accepted.work.progress, []);
  assert.equal(accepted.data.projects[0].features[0].tasks[1].actual, today());
  assert.deepEqual((await call("versions")).versions.slice(1), prior.versions);
  assert.deepEqual(
    (await call("version", { revision: accepted.revision })).data,
    accepted.data,
  );
  const restarted = await handle(
    d1Store(await mf.getD1Database("DB")),
    { id: "demo", name: "测试" },
    { op: "read", group: "demo" },
  );
  assert.deepEqual(await restarted.json(), accepted);

  // Selecting a snapshot must not write any manual feature dates or
  // change the immutable legacy promise index.
  const dual = structuredClone(accepted.data);
  const target = dual.projects[0].features[0].tasks[1];
  delete target.actual;
  target.delivery = {
    repair: 1,
    strategy: "parallel",
    testDays: 5,
    unit: "work",
  };

  dual.projects[0].review = { original: 1, baseline: 1 };
  const flags = {
    resources: true,
    planning: true,
    featureTree: true,
    dependencyTree: true,
    dualDelivery: true,
  };
  const approved = await call("save", {
    revision: accepted.revision,
    data: dual,
    ...flags,
  });
  assert.deepEqual(approved.data.projects[0].review, {
    original: 1,
    baseline: 1,
  });
  assert.equal((await call("versions")).firstBaselines.at1, undefined);
  assert.equal(approved.baselines.alpha.original.revision, 1);
  const promise = approved.baselines.alpha.original.nodes.at1;
  assert.ok(promise.due);
  assert.equal(
    (await call("report")).projects[0].features[0].tasks[1].baseline,
    promise.due,
  );
  const changed = structuredClone(dual);
  changed.projects[0].features[0].tasks[1].baseline = "2027-01-22";
  await call(
    "save",
    { ...flags, data: changed, revision: approved.revision },
    409,
  );
  const logged = await call("logEffort", {
    ...flags,
    revision: approved.revision,
    task: "at1",
    day: today(),
    days: 0.75,
    stage: "development",
  });
  assert.equal(logged.work.ledger[0].days, 0.75);
  const oldClient = await handle(
    store,
    { id: "demo", name: "测试" },
    {
      group: "demo",
      op: "save",
      ...flags,
      dualDelivery: undefined,
      revision: logged.revision,
      data: accepted.data,
    },
  );
  assert.equal(oldClient.status, 409);
  const released = await call("transition", {
    ...flags,
    revision: logged.revision,
    task: "at1",
    day: today(),
    step: "release",
  });
  assert.equal(
    released.data.projects[0].features[0].tasks[1].delivery.actual,
    today(),
  );
  const done = await call("transition", {
    ...flags,
    revision: released.revision,
    task: "at1",
    day: today(),
    step: "deliver",
  });
  assert.equal(done.data.projects[0].features[0].tasks[1].actual, today());
  assert.deepEqual(done.work.ledger, logged.work.ledger);
  assert.deepEqual(
    (await call("version", { revision: approved.revision })).data,
    dual,
  );
  assert.deepEqual(
    (await call("version", { revision: 1 })).data,
    original.data,
  );
  assert.deepEqual(
    await (
      await handle(
        d1Store(await mf.getD1Database("DB")),
        { id: "demo", name: "测试" },
        { op: "read", group: "demo" },
      )
    ).json(),
    done,
  );
  // A legacy group can opt in to a studio layout without a SQL migration.
  const studioData = structuredClone(done.data);
  const studio = {
    order: ["qaTrack", "qaWork"],
    batches: [["qaWork"]],
    fixed: [{ id: "qaTrack", from: "2027-01-04", to: "2027-01-04", rate: 0.1 }],
  };
  const assignee = studioData.people[0].id;
  studioData.projects.push({
    id: "qaStudio",
    name: "试排",
    from: "2027-01-01",
    to: "2027-01-31",
    phases: [],
    marks: [],
    features: [],
    studio,
    rootTasks: [
      {
        id: "qaWork",
        name: "接口定义",
        owner: assignee,
        days: 1,
        rate: 1,
        start: "",
      },
      {
        id: "qaTrack",
        name: "认证跟踪",
        owner: assignee,
        days: 0.1,
        rate: 0.1,
        start: "2027-01-04",
      },
    ],
  });
  const savedLayout = await call("save", {
    ...flags,
    studio: true,
    revision: done.revision,
    data: studioData,
  });
  await call(
    "save",
    { ...flags, revision: savedLayout.revision, data: done.data },
    409,
  );
  const latest = await call("read");
  assert.equal(latest.revision, savedLayout.revision);
  assert.deepEqual(latest.data.projects.at(-1).studio, studio);
  assert.deepEqual(
    (await call("version", { revision: done.revision })).data,
    done.data,
  );
  // Exercise the real D1 trigger independently of plan normalization.
  const probe = JSON.stringify({
    projects: ["one", "two"].map((id) => ({
      id,
      features: [
        { id: "f", tasks: [{ id: "task", lineage: ["source", "skip"] }] },
      ],
      rootTasks: [{ id: "parent", mergedFrom: "leaf" }],
      overheads: [{ id: "meeting" }],
      marks: [{ id: "ignore" }],
    })),
  });
  await store.write(
    "INSERT INTO plan_versions (team,revision,data,[by],[at],reason) VALUES ('legacy',9999,?,'测试',1,'触发器验证')",
    probe,
  );
  assert.deepEqual(
    (
      await store.all(
        "SELECT project,node FROM work_identities WHERE team='legacy' AND project IN ('one','two') ORDER BY project,node",
      )
    ).map((r) => r.project + "/" + r.node),
    ["one", "two"].flatMap((p) =>
      ["f", "leaf", "meeting", "parent", "source", "task"].map(
        (n) => p + "/" + n,
      ),
    ),
  );
  console.log(
    "Local D1 upgrade, execution, automatic snapshots, baseline and history OK",
  );
} finally {
  await mf.dispose();
}
