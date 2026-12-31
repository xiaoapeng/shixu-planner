import assert from "node:assert/strict";
import { Miniflare } from "miniflare";
import { readFileSync, readdirSync } from "node:fs";
import { d1Store } from "../../src/server/d1.ts";
import { handle } from "../../src/server/service.ts";
import { connect } from "../../portable/sqlite.mjs";
import { sample } from "../../src/domain/sample.ts";
import { validate } from "../../src/server/validate.ts";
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
  const editor = { id: "editor", name: "乙", manager: false, projects: ["q"] };
  data.projects.push({
    ...p,
    id: "q",
    name: "乙项目",
    rootTasks: [
      {
        id: "q1",
        name: "任务",
        owner: "p2",
        start: "2027-01-04",
        rate: 1,
        days: 1,
      },
    ],
  });
  const stored = validate(data);
  stored.projects[0].rootTasks[0].delivery = p.rootTasks[0].delivery;
  await db.write(
    "INSERT INTO teams(id,name,revision,data,members,history) VALUES(?,?,2,?,?,'[]')",
    group,
    "旧计划",
    JSON.stringify(stored),
    JSON.stringify([manager, editor]),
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
  const grants = async () => {
    const response = await handle(db, editor, {
      op: "read",
      group,
      viewer: editor.id,
    });
    assert.equal(response.status, 200);
    return (await response.json()).me.projects;
  };
  assert.deepEqual(await grants(), ["q"]);
  const before = await call({ op: "read" });
  assert.deepEqual(before.data, stored);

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
  const candidate = structuredClone(before.data);
  candidate.projects.pop();
  const attempt = async (data, revision = 3, restoreDeleted = true) => {
    const res = await handle(db, manager, {
      group,
      viewer: manager.id,
      ...flags,
      op: "save",
      data,
      revision,
      ...(restoreDeleted ? { restoreDeleted } : {}),
      action: "删除及撤销",
      studioDay: today(),
    });
    const result = await res.json();
    console.log(res.status, result.error);
    return res.status;
  };
  assert.equal(await attempt(candidate, 2, false), 200);
  const removed = await call({ op: "read" });
  assert.deepEqual(removed.data, candidate);
  assert.deepEqual(await grants(), []);
  const bad = structuredClone(before.data);
  bad.projects[0].rootTasks[0].delivery.profile.reverse();
  assert.equal(await attempt(bad), 400);
  assert.equal(await attempt(before.data, 2), 409);
  const invalid = structuredClone(before.data);
  invalid.projects[1].rootTasks[0].days = -1;
  assert.equal(await attempt(invalid), 400);
  assert.deepEqual((await call({ op: "read" })).data, removed.data);
  assert.deepEqual(await grants(), []);
  const status = await attempt(before.data);
  if (status === 200) {
    const after = await call({ op: "read" });
    assert.equal(after.revision, 4);
    assert.deepEqual(after.data, before.data);
    assert.deepEqual(await grants(), ["q"]);
  }
  return status;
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
  assert.equal(local, 200);
  console.log("SQLite 和本地 D1 回读一致");
} finally {
  sqlite.close();
  await runtime.dispose();
}
