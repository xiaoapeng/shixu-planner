import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { d1Store } from "../src/server/d1.ts";
import { endpoint } from "../src/server/service.ts";

// Exercise the real route adapter with a local binding double. Execute each
// migration statement separately, as hosted Drizzle does for D1.
function fixture(t) {
  const sqlite = new DatabaseSync(":memory:");
  t.after(() => sqlite.close());
  const dir = new URL("../drizzle/", import.meta.url);
  const sql = readdirSync(dir)
    .filter((f) => f.endsWith(".sql"))
    .sort();
  let applied = 0;
  function migrate(version = sql.length - 1) {
    while (applied <= version) {
      const file = sql[applied++];
      for (const statement of readFileSync(new URL(file, dir), "utf8").split(
        "--> statement-breakpoint",
      )) {
        if (statement.trim()) sqlite.prepare(statement).run();
      }
    }
  }
  const store = d1Store({
    prepare(sql) {
      const statement = sqlite.prepare(sql);
      return {
        bind: (...args) => ({
          first: async () => statement.get(...args) ?? null,
          all: async () => ({ results: statement.all(...args) }),
          run: async () => ({ meta: statement.run(...args) }),
        }),
      };
    },
  });
  const actor = { id: "demo", name: "丙" };
  async function call(op, params = {}) {
    const request = new Request("https://example.invalid/api/plan", {
      method: "POST",
      headers: { "x-shixu": "1" },
      body: JSON.stringify({ op, group: "demo", ...params }),
    });
    const response = await endpoint(request, store, actor);
    return { ...(await response.json()), status: response.status };
  }
  return { call, migrate };
}

test("托管台账升级未完成时保留历史读取，阻止摘要查询与计划写入，迁移结束后自动恢复", async (t) => {
  const { call, migrate } = fixture(t);
  migrate(4);
  const base = await call("read");
  const data = structuredClone(base.data);
  data.projects[0].rootTasks = [
    { id: "fresh", name: "新增", days: 1, start: "", rate: 1, owner: "" },
  ];
  const save = () =>
    call("save", {
      revision: base.revision,
      data,
      workSummary: true,
      featureTree: true,
      resources: true,
      planning: true,
      dependencyTree: true,
    });
  for (const version of [4, 5]) {
    migrate(version);
    for (const reply of [
      await call("read", { workSummary: true }),
      await save(),
    ]) {
      assert.equal(reply.status, 503);
      assert.match(reply.error, /升级/);
    }
    const unchanged = await call("read");
    assert.equal(unchanged.revision, base.revision);
    assert.deepEqual(unchanged.data, base.data);
  }
  migrate();
  assert.equal((await call("read", { workSummary: true })).status, 200);
  assert.equal((await save()).status, 200);
  assert.deepEqual(
    (await call("version", { revision: base.revision })).data,
    base.data,
  );
});

test("D1 适配器按语句迁移，创建、评审和并发写入均按组版本取回快照", async (t) => {
  const { call, migrate } = fixture(t);
  migrate();
  const plan = await call("read");
  assert.equal(plan.revision, 1);
  const review = await call("snapshot", { revision: 1, reason: "评审" });
  assert.equal(review.revision, 2);
  const args = { revision: 2, data: plan.data, action: "调整日历" };
  args.data.calendar["2027-01-25"] = false;
  const results = await Promise.all([call("save", args), call("save", args)]);
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
  const { versions } = await call("versions");
  assert.deepEqual(
    versions.map((v) => v.revision),
    [3, 2, 1],
  );
  assert.deepEqual((await call("version", { revision: 2 })).data, review.data);
  assert.deepEqual((await call("version", { revision: 3 })).data, args.data);
  const next = structuredClone(args.data);
  next.projects[0].features[0].phaseDeadline = { id: "betas3", advance: 1 };
  const deadline = await call("save", {
    revision: 3,
    data: next,
    phaseDeadlines: true,
    planning: true,
    dependencyTree: true,
  });
  assert.equal(deadline.status, 200);
  assert.equal(deadline.phaseDeadlines, true);
  const legacy = await call("save", { ...args, revision: 4, planning: true });
  assert.equal(legacy.status, 409);
  assert.match(legacy.error, /阶段截止/);
  assert.deepEqual((await call("version", { revision: 3 })).data, args.data);
  assert.deepEqual((await call("version", { revision: 4 })).data, next);
});
