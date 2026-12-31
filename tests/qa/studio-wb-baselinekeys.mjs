import assert from "node:assert/strict";
import { Miniflare } from "miniflare";
import { readFileSync, readdirSync } from "node:fs";
import { d1Store } from "../../src/server/d1.ts";
import { handle } from "../../src/server/service.ts";
import { connect } from "../../portable/sqlite.mjs";
import { sample } from "../../src/domain/sample.ts";
import { splitNode } from "../../src/domain/tree.ts";
import { today } from "../../src/runtime.ts";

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

const canonical = process.env.STUDIO_DUAL_CANONICAL === "1";
const guard = process.env.STUDIO_DUAL_CHANGE === "1";
async function exercise(db) {
  const data = sample(),
    p = data.projects[0];
  const group = "keyorder",
    manager = { id: "owner", name: "甲", manager: true, projects: [] };
  data.calendar = {};
  data.projects = [p];
  Object.assign(p, {
    from: "2027-01-01",
    to: "2027-03-31",
    features: [],
    phases: [],
    marks: [],

    rootTasks: [..."abcd"].map((id) => ({
      id,
      name: id,
      owner: "p2",
      start: "2027-01-04",
      days: 1,
      rate: 1,
    })),
  });
  const delivery = {
    repair: 0.2,
    testDays: 2,
    unit: "work",
    strategy: "custom",
    profile: [0.12, 0.08],
  };
  p.rootTasks[0].delivery = canonical
    ? delivery
    : Object.fromEntries(Object.entries(delivery).reverse());
  await db.write(
    "INSERT INTO teams(id,name,revision,data,members,history) VALUES(?,?,2,?,?,'[]')",
    group,
    "旧计划",
    JSON.stringify(data),
    JSON.stringify([manager]),
  );
  async function call(body) {
    const response = await handle(db, manager, {
      group,
      viewer: manager.id,
      ...body,
    });
    const result = await response.json();
    assert.equal(response.status, 200, result.error);
    return result;
  }
  const before = await call({ op: "read" });
  assert.deepEqual(before.data, data);

  const branch = splitNode(p, "a", "child");
  const sub = branch.tasks[0];
  delete branch.lineage;
  delete sub.lineage;
  delete sub.splitFrom;
  p.review = { original: 2, baseline: 2 };
  if (guard) sub.delivery.profile.reverse();
  await db.write(
    "UPDATE teams SET data=?,revision=3,history=? WHERE id=?",
    JSON.stringify(data),
    JSON.stringify([{ by: "甲", at: 1790000000000, action: "旧计划" }]),
    group,
  );
  const old = await call({ op: "read" });
  const get = (x) => x.baselines[p.id].original.nodes.child;
  console.log(get(old));
  const peer = structuredClone(old.data);
  peer.projects[0].name += "改";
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
  await call({
    ...flags,
    op: "save",
    revision: 3,
    data: peer,
    action: "更名",
    studioDay: today(),
  });
  const current = await call({ op: "read" });

  assert.equal(current.revision, 4);
  assert.deepEqual(current.data, peer);
  console.log(get(current));
  if (!guard)
    assert.deepEqual(get(old), {
      due: "2027-01-06",
      release: "2027-01-04",
      source: "a",
      relation: "inherited",
    });
  assert.equal(get(old).relation, guard ? "added" : "inherited");
  return get(current);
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
  console.log({ hosted, local });
  assert.deepEqual(hosted, local);
  assert.equal(local.relation, guard ? "added" : "inherited");
  console.log("SQLite 和本地 D1 回读一致");
} finally {
  sqlite.close();
  await runtime.dispose();
}
