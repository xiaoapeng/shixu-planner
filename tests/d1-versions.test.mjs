import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { d1Store } from "../src/server/d1.ts";
import { endpoint } from "../src/server/service.ts";

// Exercise the real route adapter with a local binding double. Execute each
// migration statement separately, as hosted Drizzle does for D1.
test("D1 适配器按语句迁移，创建、评审和并发写入均按组版本取回快照", async (t) => {
  const sqlite = new DatabaseSync(":memory:");
  t.after(() => sqlite.close());
  const dir = new URL("../drizzle/", import.meta.url);
  for (const file of readdirSync(dir)
    .filter((f) => f.endsWith(".sql"))
    .sort()) {
    for (const statement of readFileSync(new URL(file, dir), "utf8").split(
      "--> statement-breakpoint",
    )) {
      if (statement.trim()) sqlite.prepare(statement).run();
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
