import { mock } from "node:test";
import assert from "node:assert/strict";
import { Miniflare } from "miniflare";
import { readFileSync, readdirSync } from "node:fs";
import { d1Store } from "../../src/server/d1.ts";
import { handle } from "../../src/server/service.ts";
import { connect } from "../../portable/sqlite.mjs";
import { sample } from "../../src/domain/sample.ts";
import { schedule } from "../../src/domain/plan.ts";
import { today } from "../../src/runtime.ts";
import { splitNode } from "../../src/domain/tree.ts";
import { makeLeaf } from "../../src/domain/treeActions.ts";
import { moveStudio } from "../../src/domain/studioCapacity.ts";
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
  const results = [];
  for (const order of [false, true])
    for (const merge of [false, true]) {
      const group = "ledger" + Number(order) + Number(merge),
        manager = { id: "owner", name: "甲", manager: true, projects: [] };
      const data = sample(),
        [p] = data.projects;
      const from = day(29),
        to = "2027-02-01",
        sat = day(30);
      data.calendar = {};
      const t = {
        id: "a",
        owner: "p2",
        name: "排期",
        days: 1.21,
        rate: 1,
        start: "",
      };
      Object.assign(p, {
        from,
        to: "2027-02-28",
        marks: [],
        phases: [],
        features: [],
        rootTasks: [t],
      });
      const q = {
        ...p,
        id: "q",
        name: "外部",
        rootTasks: [
          { ...t, id: "ext", name: "值班", days: 0.8, rate: 0.4, start: from },
        ],
        studio: {
          order: ["ext"],
          batches: [],
          fixed: [{ id: "ext", from, to, rate: 0.4 }],
        },
      };
      data.projects = [p, q];
      await db.write(
        "INSERT INTO teams(id,name,revision,data,members,history) VALUES(?, ?,7,?,?,'[]')",
        group,
        group,
        JSON.stringify(data),
        JSON.stringify([manager]),
      );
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

      const post = (body, store = db) =>
        handle(store, manager, {
          ...(body.op === "logEffort"
            ? {
                planning: true,
                featureTree: true,
                dependencyTree: true,
                resources: true,
                dualDelivery: true,
              }
            : flags),
          group,
          ...body,
        });
      const check = async (body) => {
        const r = await post(body),
          v = await r.json();
        assert.equal(r.status, 200, v.error);
        return v;
      };
      const read = () => check({ op: "read" });
      const save = (data, revision) => ({
        op: "save",
        data,
        revision,
        action: "隔离核对",
        studioDay: today(),
      });
      const log = (task, revision, days) => ({
        op: "logEffort",
        revision,
        task,
        stage: "development",
        day: today(),
        days,
      });
      await read();
      let before = await check(log("ext", 7, 0.39));
      if (merge) {
        const draft = structuredClone(before.data);
        splitNode(draft.projects[1], "ext", "child");
        before = await check(save(draft, before.revision));
      }
      const old = merge ? "child" : "ext",
        next = merge ? "ext" : "child";
      const structure = structuredClone(before.data);
      if (merge) makeLeaf(structure.projects[1], "ext", 1);
      else splitNode(structure.projects[1], "ext", "child");
      const commands = [
        save(structure, before.revision),
        log(old, before.revision, 0),
      ];
      if (order) commands.reverse();
      const responses = [];
      if (process.env.STUDIO_LEDGER_GATE === "1") {
        // Hold only the second writer immediately before the conditional update.
        const ready = Promise.withResolvers(),
          go = Promise.withResolvers();
        const delayed = post(commands[1], {
          ...db,
          async write(sql, ...args) {
            if (sql.startsWith("UPDATE teams SET ")) {
              ready.resolve();
              await go.promise;
            }
            return db.write(sql, ...args);
          },
        });
        try {
          await Promise.race([
            ready.promise,
            delayed.then((r) => {
              throw Error("提前返回 " + r.status);
            }),
          ]);
          responses.push(await post(commands[0]));
        } finally {
          go.resolve();
        }
        responses.push(await delayed);
        assert.equal(responses[0].status, 200);
      } else
        responses.push(
          ...(await Promise.all(commands.map((body) => post(body)))),
        );
      assert.deepEqual(responses.map((r) => r.status).sort(), [200, 409]);
      const winner = commands[responses.findIndex((r) => r.status === 200)].op;
      const first = await read();
      assert.equal(first.revision, before.revision + 1);
      const entries = (v) =>
        v.work.ledger.map((x) => [x.task, x.person, x.days]);
      assert.deepEqual(entries(first), [
        [winner === "save" ? next : old, "p2", winner === "save" ? 0.39 : 0],
      ]);
      await check(
        winner === "save"
          ? log(next, first.revision, 0)
          : save(structure, first.revision),
      );
      const second = await read();
      assert.deepEqual(entries(second), [[next, "p2", 0]]);
      assert.deepEqual(
        second.work.events.map((x) => [x.task, x.days]),
        [
          [next, 0.39],
          [next, 0],
        ],
      );
      const adjusted = structuredClone(second.data);
      adjusted.calendar[sat] = true;
      const third = await check(save(adjusted, second.revision));
      const placed = moveStudio(third.data, p.id, ["a"], from, today());
      await check(save(placed, third.revision));
      const final = await read();
      assert.deepEqual(final.work.ledger, second.work.ledger);
      assert.deepEqual(final.work.events, second.work.events);
      assert.equal(final.data.projects[1].studio.fixed[0].id, next);
      assert.deepEqual(
        schedule(final.data.projects[0].rootTasks[0], final.data.calendar)
          .slots,
        [
          { day: from, load: 0.6 },
          { day: sat, load: 0.6 },
          { day: to, load: 0.01 },
        ],
      );
      console.log({ group, winner, revision: final.revision });
      results.push([final.data, entries(final)]);
    }
  return results;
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
  mock.timers.enable({
    apis: ["Date"],
    now: Date.parse("2027-01-29T04:00:00Z"),
  });
  const local = await exercise(sqlite);
  const hosted = await exercise(d1Store(db));
  assert.deepEqual(hosted, local);
  console.log("SQLite 与本地 D1 固定项继承、并发更正、日历与余量保存一致");
} finally {
  mock.timers.reset();
  sqlite.close();
  await runtime.dispose();
}
