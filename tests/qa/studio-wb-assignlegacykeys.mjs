import assert from "node:assert/strict";
import { Miniflare } from "miniflare";
import { readFileSync, readdirSync } from "node:fs";
import { d1Store } from "../../src/server/d1.ts";
import { handle } from "../../src/server/service.ts";
import { connect } from "../../portable/sqlite.mjs";
import { sample } from "../../src/domain/sample.ts";
import {
  replay,
  rebaseActions,
  projectSignature,
} from "../../src/ui/studio/draft.ts";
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
    studio: { order: [..."abcd"], fixed: [], batches: [] },
    rootTasks: [..."abcd"].map((id) => ({
      id,
      name: id,
      owner: "",
      start: "",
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
  const base = { data: before.data, pid: p.id, revision: 2, day: today() };
  const local = replay(
    base,
    [
      { kind: "assign", ids: ["a", "b"], owner: "p0" },
      { kind: "assign", ids: ["a", "b"], owner: "p2" },
      { kind: "priority", id: "c", target: "d" },
    ],
    true,
  );
  const peer = structuredClone(data),
    q = peer.projects[0];
  q.studio.batches = [["a", "b"]];
  q.rootTasks[0].owner = q.rootTasks[1].owner = "p2";
  if (guard) q.rootTasks[0].delivery.profile.reverse();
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
    revision: 2,
    data: peer,
    action: "异端合批",
    studioDay: today(),
  });
  const current = await call({ op: "read" });
  assert.equal(current.revision, 3);
  assert.deepEqual(current.data, peer);
  console.log(
    [before, current].map((state) =>
      Object.keys(state.data.projects[0].rootTasks[0].delivery).join(","),
    ),
  );
  const commands = rebaseActions(base, local);
  try {
    const result = replay(
      { ...base, data: current.data, revision: 3 },
      commands,
    );
    assert.deepEqual(
      result.actions.map((c) => c.kind),
      ["priority"],
    );
    assert.equal(
      projectSignature(result.project),
      projectSignature(local.project),
    );
    return "passed";
  } catch (error) {
    return error.message;
  }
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
  assert.equal(hosted, local);
  if (guard) assert.match(local, /第 1 步未完成/);
  else assert.equal(local, "passed");
  console.log("SQLite 和本地 D1 回读一致");
} finally {
  sqlite.close();
  await runtime.dispose();
}
